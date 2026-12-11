"""PySpark MLlib training pipeline for BrewFlow.

Reads Parquet DWH tables (historical + live PostgreSQL extracts) and trains:
  1. POS Upsell & "Frequently Bought Together": pyspark.ml.fpm.FPGrowth
  2. Hourly Drink & Ingredient Demand Forecasting: pyspark.ml.regression.GBTRegressor
     (benchmarked against RandomForestRegressor)

Persists output Parquet tables + JSON artifacts + PostgreSQL tables:
  - ml_upsell_rule
  - ml_demand_forecast
  - ml_model_run
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

# PySpark workers must use the same Python 3.12 interpreter as the driver.
os.environ["PYSPARK_PYTHON"] = sys.executable
os.environ["PYSPARK_DRIVER_PYTHON"] = sys.executable

# PySpark 3.5 requires Java 8/11/17 (not JDK 27). Prefer JDK 17 when installed.
JDK17 = Path(r"C:\Program Files\Java\jdk-17.0.2")
if JDK17.exists():
    os.environ["JAVA_HOME"] = str(JDK17)
    os.environ["PATH"] = f"{JDK17 / 'bin'};{os.environ.get('PATH', '')}"

import pandas as pd
import psycopg
import requests
from pyspark.ml.evaluation import RegressionEvaluator
from pyspark.ml.feature import VectorAssembler
from pyspark.ml.fpm import FPGrowth
from pyspark.ml.regression import GBTRegressor, RandomForestRegressor
from pyspark.sql import DataFrame, SparkSession, functions as F

BISHKEK_LAT = 42.8746
BISHKEK_LON = 74.5698

# Canonical title aliases so rules match both Russian demo-seed and English test fixtures
ENGLISH_ALIASES = {
    "Эспрессо": "Espresso",
    "Американо": "Americano",
    "Капучино": "Cappuccino",
    "Латте": "Latte",
    "Флэт Уайт": "Flat white",
    "Раф": "Raf",
    "Чёрный чай": "Black tea",
    "Матча латте": "Matcha latte",
    "Круассан": "Croissant",
    "Миндальный круассан": "Almond croissant",
    "Чизкейк": "Cheesecake",
}


def build_spark() -> SparkSession:
    return (
        SparkSession.builder.appName("BrewFlowMLlib")
        .master("local[*]")
        .config("spark.driver.memory", "2g")
        .config("spark.default.parallelism", "4")
        .config("spark.sql.shuffle.partitions", "8")
        .config("spark.sql.session.timeZone", "UTC")
        .config("spark.ui.enabled", "false")
        .getOrCreate()
    )


def read_merged_parquet(spark: SparkSession, parquet_dir: Path, base_name: str, live_name: str) -> DataFrame:
    base_path = parquet_dir / base_name
    live_path = parquet_dir / live_name
    dfs: list[DataFrame] = []
    if base_path.exists():
        dfs.append(spark.read.parquet(str(base_path)))
    if live_path.exists():
        live_df = spark.read.parquet(str(live_path))
        if live_df.count() > 0:
            dfs.append(live_df)
    if not dfs:
        raise FileNotFoundError(f"Missing Parquet input {base_path}")
    out = dfs[0]
    for extra in dfs[1:]:
        out = out.unionByName(extra, allowMissingColumns=True)
    return out


# ---------------------------------------------------------------------------
# 1. POS Upsell & "Frequently Bought Together" (FPGrowth)
# ---------------------------------------------------------------------------

def train_fpgrowth_upsell(
    orders_df: DataFrame,
    lines_df: DataFrame,
    mods_df: DataFrame,
    out_dir: Path,
) -> tuple[pd.DataFrame, dict]:
    """Mine association rules per time window and all-day using PySpark FPGrowth."""
    oat_lines = (
        mods_df.filter(F.col("option_title").isin("Овсяное", "Oat"))
        .select("order_line_id")
        .distinct()
        .withColumn("has_oat", F.lit(True))
    )
    enriched = (
        lines_df.join(oat_lines, on="order_line_id", how="left")
        .join(orders_df.select("order_id", "hour_of_day"), on="order_id", how="inner")
        .withColumn(
            "token",
            F.when(
                F.col("has_oat") & F.col("item_title").isin("Флэт Уайт", "Flat white", "Латте", "Latte", "Капучино"),
                F.concat(F.col("item_title"), F.lit(" + Овсяное")),
            ).otherwise(F.col("item_title")),
        )
        .withColumn(
            "time_window",
            F.when((F.col("hour_of_day") >= 8) & (F.col("hour_of_day") < 11), "MORNING_08_10")
            .when((F.col("hour_of_day") >= 11) & (F.col("hour_of_day") < 14), "MIDDAY_10_14")
            .when((F.col("hour_of_day") >= 14) & (F.col("hour_of_day") < 19), "AFTERNOON_14_18")
            .otherwise("ALL_DAY"),
        )
    )

    rules_rows: list[dict] = []
    windows = ["ALL_DAY", "MORNING_08_10", "MIDDAY_10_14", "AFTERNOON_14_18"]

    for window in windows:
        if window == "ALL_DAY":
            sub = enriched
            min_support = 0.008
        else:
            sub = enriched.filter(F.col("time_window") == window)
            min_support = 0.010

        baskets = (
            sub.groupBy("order_id")
            .agg(
                F.array_distinct(
                    F.flatten(F.collect_list(F.array(F.col("item_title"), F.col("token"))))
                ).alias("items")
            )
            .filter(F.size("items") >= 2)
        )
        total_baskets = baskets.count()
        if total_baskets < 20:
            continue

        fp = FPGrowth(itemsCol="items", minSupport=min_support, minConfidence=0.20)
        model = fp.fit(baskets)
        rules = (
            model.associationRules.filter(F.size("antecedent") == 1)
            .filter(F.size("consequent") == 1)
            .filter(F.col("lift") > 1.02)
            .orderBy(F.desc("confidence"), F.desc("lift"))
            .limit(40)
            .collect()
        )
        for row in rules:
            ant = str(row["antecedent"][0])
            con = str(row["consequent"][0])
            if ant.split(" + ")[0] == con.split(" + ")[0]:
                continue
            if " + " in con:
                continue
            rules_rows.append({
                "id": str(uuid.uuid4()),
                "antecedent_key": ant,
                "antecedent_label": ant,
                "consequent_title": con,
                "time_window": window,
                "support": round(float(row["support"]), 4),
                "confidence": round(float(row["confidence"]), 4),
                "lift": round(float(row["lift"]), 4),
                "sample_count": int(total_baskets),
            })

    rules_df = pd.DataFrame(rules_rows)
    if not rules_df.empty:
        rules_df = (
            rules_df.sort_values(["confidence", "lift"], ascending=[False, False])
            .drop_duplicates(subset=["antecedent_key", "consequent_title", "time_window"])
            .head(80)
        )
    rules_df.to_parquet(out_dir / "upsell_rules.parquet", index=False)

    metrics = {
        "algorithm": "FPGrowth (PySpark MLlib)",
        "rules_mined": int(len(rules_df)),
        "top_confidence": float(rules_df["confidence"].max()) if not rules_df.empty else 0.0,
        "top_lift": float(rules_df["lift"].max()) if not rules_df.empty else 0.0,
    }
    print("FPGrowth trained:", metrics)
    return rules_df, metrics


# ---------------------------------------------------------------------------
# 2. Hourly Drink & Ingredient Demand Forecasting (GBTRegressor vs RF)
# ---------------------------------------------------------------------------

def fetch_forecast_weather() -> list[dict]:
    """Fetch next 4 hours weather from Open-Meteo or return clean Bishkek fallback."""
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    try:
        resp = requests.get(
            "https://api.open-meteo.com/v1/forecast",
            params={
                "latitude": BISHKEK_LAT,
                "longitude": BISHKEK_LON,
                "hourly": "temperature_2m,precipitation",
                "forecast_days": 2,
                "timezone": "UTC",
            },
            timeout=6,
        )
        if resp.ok:
            h = resp.json()["hourly"]
            rows = []
            for t_str, temp, prec in zip(h["time"], h["temperature_2m"], h["precipitation"]):
                ts = datetime.fromisoformat(t_str).replace(tzinfo=timezone.utc)
                if now <= ts < now + timedelta(hours=4):
                    cond = "Rain" if prec > 0.3 else ("Hot" if temp >= 24 else ("Cold" if temp <= 4 else "Clear"))
                    rows.append({"ts": ts, "temp_c": float(temp), "precip_mm": float(prec), "cond": cond})
            if len(rows) == 4:
                return rows
    except Exception:
        pass
    return [
        {"ts": now + timedelta(hours=i), "temp_c": 14.0, "precip_mm": 0.0, "cond": "Clear"}
        for i in range(4)
    ]


def train_demand_forecasting(
    spark: SparkSession,
    orders_df: DataFrame,
    lines_df: DataFrame,
    mods_df: DataFrame,
    weather_df: DataFrame,
    stock_df: pd.DataFrame,
    out_dir: Path,
) -> tuple[pd.DataFrame, dict]:
    """Train GBTRegressor (and benchmark RandomForestRegressor) per key ingredient."""
    line_mods = mods_df.groupBy("order_line_id").agg(
        F.max(F.when(F.col("option_title").isin("S"), 1).otherwise(0)).alias("is_s"),
        F.max(F.when(F.col("option_title").isin("L"), 1).otherwise(0)).alias("is_l"),
        F.max(F.when(F.col("option_title").isin("Овсяное", "Oat"), 1).otherwise(0)).alias("is_oat"),
        F.max(F.when(F.col("option_title").isin("Соевое", "Миндальное", "Soy", "Almond"), 1).otherwise(0)).alias("is_soy"),
        F.max(F.when(F.col("option_title").isin("Безлактозное", "Lactose-free"), 1).otherwise(0)).alias("is_lf"),
        F.max(F.when(F.col("option_title").isin("Доп. шот", "Shot"), 1).otherwise(0)).alias("extra_shot"),
    )

    lines_with_mods = (
        lines_df.join(line_mods, on="order_line_id", how="left")
        .fillna(0, subset=["is_s", "is_l", "is_oat", "is_soy", "is_lf", "extra_shot"])
        .withColumn("timestamp_hour", F.date_trunc("hour", F.col("placed_at")))
    )

    milk_drink = F.col("item_title").isin(
        "Капучино", "Латте", "Флэт Уайт", "Раф", "Матча латте",
        "Cappuccino", "Latte", "Flat white", "Raf", "Matcha latte",
    )
    milk_liters = F.when(
        milk_drink,
        F.when(F.col("is_s") == 1, 0.16)
        .when(F.col("is_l") == 1, 0.28)
        .otherwise(0.22),
    ).when(F.col("item_title").isin("Американо", "Americano") & ((F.col("is_oat") == 1) | (F.col("is_soy") == 1)), 0.06).otherwise(0.0)

    is_alt_milk = (F.col("is_oat") == 1) | (F.col("is_soy") == 1) | (F.col("is_lf") == 1)
    espresso_base = (
        F.when(F.col("item_title").isin("Флэт Уайт", "Flat white"), 2)
        .when(F.col("item_title").isin("Эспрессо", "Американо", "Капучино", "Латте", "Раф",
                                       "Espresso", "Americano", "Cappuccino", "Latte", "Raf"),
              F.when(F.col("is_l") == 1, 2).otherwise(1))
        .otherwise(0)
    )
    is_pastry = F.when(
        (F.col("category").isin("Выпечка", "Pastries"))
        | F.col("item_title").isin("Круассан", "Миндальный круассан", "Чизкейк", "Croissant", "Almond croissant", "Cheesecake"),
        1,
    ).otherwise(0)

    ing_lines = (
        lines_with_mods.withColumn("whole_milk_l", F.when(~is_alt_milk, milk_liters).otherwise(0.0) * F.col("quantity"))
        .withColumn("oat_milk_l", F.when(F.col("is_oat") == 1, milk_liters).otherwise(0.0) * F.col("quantity"))
        .withColumn("soy_milk_l", F.when(F.col("is_soy") == 1, milk_liters).otherwise(0.0) * F.col("quantity"))
        .withColumn("espresso_shots", (espresso_base + F.col("extra_shot")) * F.col("quantity"))
        .withColumn("pastries_pcs", is_pastry * F.col("quantity"))
    )

    hourly_ing = ing_lines.groupBy("timestamp_hour").agg(
        F.sum("whole_milk_l").alias("whole_milk_l"),
        F.sum("oat_milk_l").alias("oat_milk_l"),
        F.sum("soy_milk_l").alias("soy_milk_l"),
        F.sum("espresso_shots").cast("double").alias("espresso_shots"),
        F.sum("pastries_pcs").cast("double").alias("pastries_pcs"),
    )

    hourly_orders = orders_df.withColumn("timestamp_hour", F.date_trunc("hour", F.col("placed_at"))).groupBy("timestamp_hour").agg(
        F.first("hour_of_day").alias("hour_of_day"),
        F.first("day_of_week").alias("day_of_week"),
        F.first("is_weekend").alias("is_weekend"),
        F.first("is_holiday").alias("is_holiday"),
    )

    joined = (
        hourly_orders.join(hourly_ing, on="timestamp_hour", how="inner")
        .join(weather_df.select("timestamp_hour", "temp_c", "precip_mm"), on="timestamp_hour", how="left")
        .fillna({"temp_c": 14.0, "precip_mm": 0.0})
    )

    feature_cols = ["hour_of_day", "day_of_week", "is_weekend", "is_holiday", "temp_c", "precip_mm"]
    assembler = VectorAssembler(inputCols=feature_cols, outputCol="features")
    feat_df = assembler.transform(joined).coalesce(4).cache()

    train_df, test_df = feat_df.randomSplit([0.8, 0.2], seed=42)
    train_df.cache()
    test_df.cache()
    rmse_eval = RegressionEvaluator(metricName="rmse", predictionCol="prediction")
    r2_eval = RegressionEvaluator(metricName="r2", predictionCol="prediction")

    forecast_hours = fetch_forecast_weather()
    block_start = forecast_hours[0]["ts"]
    block_end = block_start + timedelta(hours=4)

    future_rows = []
    for fh in forecast_hours:
        ts = fh["ts"]
        local_hour = (ts.hour + 6) % 24
        model_hour = local_hour if 7 <= local_hour <= 21 else 9
        dow = ts.weekday()
        future_rows.append({
            "hour_of_day": model_hour,
            "day_of_week": dow,
            "is_weekend": 1 if dow >= 5 else 0,
            "is_holiday": 0,
            "temp_c": fh["temp_c"],
            "precip_mm": fh["precip_mm"],
        })
    future_spark = assembler.transform(spark.createDataFrame(future_rows)).coalesce(1)

    targets = [
        ("whole_milk_l", "Whole Milk (Молоко обычное)", "L"),
        ("oat_milk_l", "Oat Milk (Овсяное молоко)", "L"),
        ("soy_milk_l", "Soy & Almond Milk (Соевое/Миндальное)", "L"),
        ("espresso_shots", "Espresso Shots (Эспрессо шоты)", "shots"),
        ("pastries_pcs", "Pastries (Выпечка)", "pcs"),
    ]

    stock_map = stock_df.set_index("code").to_dict("index") if not stock_df.empty else {}
    forecast_records = []
    model_metrics = {}

    for col_name, title, unit in targets:
        rmse_eval.setLabelCol(col_name)
        r2_eval.setLabelCol(col_name)

        gbt = GBTRegressor(featuresCol="features", labelCol=col_name, maxIter=20, maxDepth=5, seed=42)
        gbt_model = gbt.fit(train_df)
        gbt_preds = gbt_model.transform(test_df)
        gbt_rmse = float(rmse_eval.evaluate(gbt_preds))
        gbt_r2 = float(r2_eval.evaluate(gbt_preds))

        rf = RandomForestRegressor(featuresCol="features", labelCol=col_name, numTrees=20, maxDepth=6, seed=42)
        rf_model = rf.fit(train_df)
        rf_rmse = float(rmse_eval.evaluate(rf_model.transform(test_df)))

        best_model = gbt_model if gbt_rmse <= rf_rmse else rf_model
        best_algo = "GBTRegressor" if gbt_rmse <= rf_rmse else "RandomForestRegressor"

        preds_4h = best_model.transform(future_spark).select("prediction").collect()
        total_4h = max(0.5, sum(max(0.0, float(r["prediction"])) for r in preds_4h))

        s_info = stock_map.get(col_name, {"current_stock": 20.0, "low_threshold": 5.0})
        cur_stock = float(s_info["current_stock"])
        low_thresh = float(s_info["low_threshold"])

        hourly_rate = max(0.01, total_4h / 4.0)
        hours_left = round(cur_stock / hourly_rate, 2)
        depletion_at = block_start + timedelta(hours=hours_left)
        recommend_low = (cur_stock - total_4h) <= low_thresh or hours_left <= 6.0

        forecast_records.append({
            "id": str(uuid.uuid4()),
            "forecast_block_start": block_start,
            "forecast_block_end": block_end,
            "ingredient_code": col_name,
            "ingredient_title": title,
            "unit": unit,
            "predicted_demand": round(total_4h, 2),
            "current_stock": round(cur_stock, 2),
            "estimated_depletion_at": depletion_at,
            "hours_until_depletion": hours_left,
            "recommend_low_stock": bool(recommend_low),
            "weather_temp_c": round(forecast_hours[0]["temp_c"], 1),
            "weather_condition": forecast_hours[0]["cond"],
            "is_holiday": False,
            "model_name": f"{best_algo} (PySpark MLlib)",
        })
        model_metrics[col_name] = {
            "algorithm": best_algo,
            "gbt_rmse": round(gbt_rmse, 3),
            "rf_rmse": round(rf_rmse, 3),
            "r2": round(gbt_r2, 3),
            "predicted_4h": round(total_4h, 2),
        }

    train_df.unpersist()
    test_df.unpersist()
    feat_df.unpersist()
    forecast_df = pd.DataFrame(forecast_records)
    forecast_df.to_parquet(out_dir / "demand_forecasts.parquet", index=False)
    print("Demand forecasting trained:", model_metrics)
    return forecast_df, model_metrics


# ---------------------------------------------------------------------------
# Persist artifacts into PostgreSQL for low-latency Spring Boot serving
# ---------------------------------------------------------------------------

def save_to_postgres(
    dsn: str,
    rules_df: pd.DataFrame,
    forecast_df: pd.DataFrame,
    run_summaries: list[dict],
) -> None:
    now = datetime.now(timezone.utc)
    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            cur.execute("select id, title from menu_item where active = true")
            title_to_id: dict[str, str] = {}
            for item_id, title in cur.fetchall():
                title_to_id[title.strip().lower()] = str(item_id)
                for ru, en in ENGLISH_ALIASES.items():
                    if title.strip().lower() == en.lower():
                        title_to_id[ru.lower()] = str(item_id)
                    elif title.strip().lower() == ru.lower():
                        title_to_id[en.lower()] = str(item_id)

            cur.execute("delete from ml_upsell_rule")
            for _, r in rules_df.iterrows():
                base_ant = str(r["antecedent_key"]).split(" + ")[0].strip().lower()
                con_title = str(r["consequent_title"]).strip()
                ant_id = title_to_id.get(base_ant)
                con_id = title_to_id.get(con_title.lower())
                cur.execute(
                    """
                    insert into ml_upsell_rule (
                        id, antecedent_key, antecedent_item_id, antecedent_label,
                        consequent_item_id, consequent_title, time_window,
                        support, confidence, lift, sample_count, trained_at
                    ) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        r["id"],
                        r["antecedent_key"],
                        ant_id,
                        r["antecedent_label"],
                        con_id,
                        con_title,
                        r["time_window"],
                        float(r["support"]),
                        float(r["confidence"]),
                        float(r["lift"]),
                        int(r["sample_count"]),
                        now,
                    ),
                )

            cur.execute("delete from ml_demand_forecast")
            for _, f in forecast_df.iterrows():
                cur.execute(
                    """
                    insert into ml_demand_forecast (
                        id, forecast_block_start, forecast_block_end, ingredient_code,
                        ingredient_title, unit, predicted_demand, current_stock,
                        estimated_depletion_at, hours_until_depletion, recommend_low_stock,
                        weather_temp_c, weather_condition, is_holiday, model_name, trained_at
                    ) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        f["id"],
                        f["forecast_block_start"].to_pydatetime(),
                        f["forecast_block_end"].to_pydatetime(),
                        f["ingredient_code"],
                        f["ingredient_title"],
                        f["unit"],
                        float(f["predicted_demand"]),
                        float(f["current_stock"]),
                        f["estimated_depletion_at"].to_pydatetime(),
                        float(f["hours_until_depletion"]),
                        bool(f["recommend_low_stock"]),
                        float(f["weather_temp_c"]),
                        f["weather_condition"],
                        bool(f["is_holiday"]),
                        f["model_name"],
                        now,
                    ),
                )

            for run in run_summaries:
                cur.execute(
                    """
                    insert into ml_model_run (
                        id, model_key, algorithm, dataset_rows, metrics_json, parquet_path, trained_at
                    ) values (%s, %s, %s, %s, %s::jsonb, %s, %s)
                    """,
                    (
                        str(uuid.uuid4()),
                        run["model_key"],
                        run["algorithm"],
                        int(run["dataset_rows"]),
                        json.dumps(run["metrics"]),
                        run["parquet_path"],
                        now,
                    ),
                )
        conn.commit()
    print("Persisted trained ML artifacts to PostgreSQL.")


def load_stock_from_postgres(dsn: str) -> pd.DataFrame:
    try:
        with psycopg.connect(dsn) as conn:
            return pd.read_sql_query("select code, current_stock::double precision, low_threshold::double precision from ingredient_stock", conn)
    except Exception:
        return pd.DataFrame([
            {"code": "whole_milk_l", "current_stock": 18.0, "low_threshold": 4.0},
            {"code": "oat_milk_l", "current_stock": 7.5, "low_threshold": 3.0},
            {"code": "soy_milk_l", "current_stock": 6.0, "low_threshold": 2.0},
            {"code": "espresso_shots", "current_stock": 420.0, "low_threshold": 90.0},
            {"code": "pastries_pcs", "current_stock": 35.0, "low_threshold": 10.0},
        ])


def main() -> None:
    parser = argparse.ArgumentParser(description="Train BrewFlow PySpark MLlib models from Parquet DWH")
    parser.add_argument("--parquet-dir", type=Path, default=Path(__file__).resolve().parent / "data" / "parquet")
    parser.add_argument("--out-dir", type=Path, default=Path(__file__).resolve().parent / "data" / "output")
    parser.add_argument(
        "--dsn",
        default=os.environ.get("BREWFLOW_PG_DSN", "host=127.0.0.1 port=55432 dbname=brewflow user=postgres"),
    )
    parser.add_argument("--skip-db", action="store_true")
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    spark = build_spark()
    try:
        orders_df = read_merged_parquet(spark, args.parquet_dir, "orders.parquet", "live_orders.parquet").cache()
        lines_df = read_merged_parquet(spark, args.parquet_dir, "order_lines.parquet", "live_order_lines.parquet").cache()
        mods_df = read_merged_parquet(spark, args.parquet_dir, "order_line_modifiers.parquet", "live_order_line_modifiers.parquet").cache()
        weather_df = spark.read.parquet(str(args.parquet_dir / "weather_hourly.parquet")).cache()

        order_count = orders_df.count()
        stock_df = pd.DataFrame() if args.skip_db else load_stock_from_postgres(args.dsn)

        rules_df, fp_metrics = train_fpgrowth_upsell(orders_df, lines_df, mods_df, args.out_dir)
        forecast_df, demand_metrics = train_demand_forecasting(
            spark, orders_df, lines_df, mods_df, weather_df, stock_df, args.out_dir
        )

        summary = {
            "trained_at": datetime.now(timezone.utc).isoformat(),
            "parquet_dir": str(args.parquet_dir),
            "orders_count": order_count,
            "upsell": fp_metrics,
            "demand_forecast": demand_metrics,
        }
        (args.out_dir / "model_metrics.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")

        if not args.skip_db:
            runs = [
                {
                    "model_key": "pos_upsell_fpgrowth",
                    "algorithm": fp_metrics["algorithm"],
                    "dataset_rows": order_count,
                    "metrics": fp_metrics,
                    "parquet_path": str(args.parquet_dir / "order_lines.parquet"),
                },
                {
                    "model_key": "ingredient_demand_forecast",
                    "algorithm": "GBTRegressor / RandomForestRegressor (PySpark MLlib)",
                    "dataset_rows": order_count,
                    "metrics": demand_metrics,
                    "parquet_path": str(args.parquet_dir / "orders.parquet"),
                },
            ]
            save_to_postgres(args.dsn, rules_df, forecast_df, runs)
    finally:
        spark.stop()


if __name__ == "__main__":
    main()
