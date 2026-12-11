"""Generate a realistic 180-day BrewFlow coffee shop dataset in Parquet format.

Produces:
  - analytics/data/parquet/orders.parquet
  - analytics/data/parquet/order_lines.parquet
  - analytics/data/parquet/order_line_modifiers.parquet
  - analytics/data/parquet/kds_transitions.parquet
  - analytics/data/parquet/weather_hourly.parquet

The generator embeds real behavioral patterns so PySpark MLlib models learn
meaningful signals:
  1. FPGrowth upsell rules (e.g., Flat White + Oat Milk 08-10 AM -> Almond Croissant ~42%).
  2. Time-series + weather + holiday demand patterns for GBTRegressor.
  3. Queue-depth / barista-count / modifier-complexity prep times for Linear/RF regression.
"""

from __future__ import annotations

import argparse
import os
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import requests

BISHKEK_LAT = 42.8746
BISHKEK_LON = 74.5698

# Fixed namespace so synthetic item UUIDs are deterministic across runs
NS = uuid.UUID("7f3b9a10-4c11-4f82-9a12-000000000001")

MENU_ITEMS = [
    # (title, category, base_price, weight, has_size, has_milk, has_syrup, is_pastry)
    ("Эспрессо", "Кофе", 120.0, 0.08, False, False, True, False),
    ("Американо", "Кофе", 140.0, 0.14, False, True, True, False),
    ("Капучино", "Кофе", 180.0, 0.22, True, True, True, False),
    ("Латте", "Кофе", 190.0, 0.24, True, True, True, False),
    ("Флэт Уайт", "Кофе", 200.0, 0.11, True, True, False, False),
    ("Раф", "Кофе", 230.0, 0.09, True, True, True, False),
    ("Чёрный чай", "Чай", 90.0, 0.05, False, False, False, False),
    ("Матча латте", "Чай", 250.0, 0.07, True, True, False, False),
]

PASTRY_ITEMS = [
    ("Круассан", "Выпечка", 110.0),
    ("Миндальный круассан", "Выпечка", 155.0),
    ("Чизкейк", "Выпечка", 260.0),
]

SIZES = [("S", 0.0, 0.25), ("M", 40.0, 0.50), ("L", 70.0, 0.25)]
MILKS = [
    ("Обычное", 0.0, 0.58),
    ("Овсяное", 45.5, 0.25),
    ("Соевое", 40.0, 0.09),
    ("Миндальное", 55.25, 0.05),
    ("Безлактозное", 30.0, 0.03),
]
SYRUPS = [("Ваниль", 25.0), ("Карамель", 25.0), ("Лесной орех", 27.5)]

HOLIDAY_DATES = {
    (1, 1), (1, 7), (2, 23), (3, 8), (3, 21), (5, 1), (5, 5), (5, 9), (8, 31), (11, 7), (11, 8),
}


def item_uuid(title: str) -> str:
    return str(uuid.uuid5(NS, f"item:{title}"))


def fetch_or_synthesize_weather(start_date: datetime, days: int) -> pd.DataFrame:
    """Fetch historical hourly weather from Open-Meteo or fall back to a seasonal curve."""
    end_date = start_date + timedelta(days=days - 1)
    try:
        resp = requests.get(
            "https://archive-api.open-meteo.com/v1/archive",
            params={
                "latitude": BISHKEK_LAT,
                "longitude": BISHKEK_LON,
                "start_date": start_date.strftime("%Y-%m-%d"),
                "end_date": end_date.strftime("%Y-%m-%d"),
                "hourly": "temperature_2m,precipitation",
                "timezone": "UTC",
            },
            timeout=8,
        )
        if resp.ok:
            hourly = resp.json()["hourly"]
            df = pd.DataFrame({
                "timestamp_hour": pd.to_datetime(hourly["time"], utc=True),
                "temp_c": pd.Series(pd.to_numeric(hourly["temperature_2m"], errors="coerce")).fillna(14.0),
                "precip_mm": pd.Series(pd.to_numeric(hourly["precipitation"], errors="coerce")).fillna(0.0),
            })
            df["weather_condition"] = np.where(
                df["precip_mm"] > 0.3,
                "Rain",
                np.where(df["temp_c"] >= 24.0, "Hot", np.where(df["temp_c"] <= 4.0, "Cold", "Clear")),
            )
            df["is_holiday"] = [
                1 if (ts.month, ts.day) in HOLIDAY_DATES else 0 for ts in df["timestamp_hour"]
            ]
            print(f"Fetched {len(df)} hourly weather rows from Open-Meteo.")
            return df
    except Exception as exc:
        print(f"Open-Meteo unavailable ({exc}); using deterministic Bishkek seasonal weather.")

    rng = np.random.default_rng(42)
    hours = pd.date_range(start=start_date, periods=days * 24, freq="1h", tz="UTC")
    doy = hours.day_of_year.to_numpy()
    hod = hours.hour.to_numpy()
    seasonal = 13.0 + 13.0 * np.sin(2 * np.pi * (doy - 105) / 365.0)
    diurnal = 5.5 * np.sin(2 * np.pi * (hod - 9) / 24.0)
    temp = np.round(seasonal + diurnal + rng.normal(0, 2.0, size=len(hours)), 1)
    rain_mask = rng.random(len(hours)) < 0.12
    precip = np.where(rain_mask, np.round(rng.exponential(1.4, size=len(hours)), 2), 0.0)
    cond = np.where(
        precip > 0.3, "Rain", np.where(temp >= 24.0, "Hot", np.where(temp <= 4.0, "Cold", "Clear"))
    )
    is_hol = np.array([1 if (ts.month, ts.day) in HOLIDAY_DATES else 0 for ts in hours], dtype=np.int32)
    return pd.DataFrame({
        "timestamp_hour": hours,
        "temp_c": temp,
        "precip_mm": precip,
        "weather_condition": cond,
        "is_holiday": is_hol,
    })


def generate_dataset(days: int, seed: int, out_dir: Path) -> None:
    rng = np.random.default_rng(seed)
    out_dir.mkdir(parents=True, exist_ok=True)

    # End yesterday UTC so live orders added today are strictly newer
    end_day = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=1)
    start_day = end_day - timedelta(days=days - 1)

    weather_df = fetch_or_synthesize_weather(start_day, days)
    weather_lookup = weather_df.set_index("timestamp_hour").to_dict("index")

    # Opening hours 07:00 - 21:59 local (~01:00-16:00 UTC, we simulate cafe local hours mapped cleanly)
    # Use UTC hour = local hour for clean 07..21 hourly buckets in Spark
    hour_weights = {
        7: 0.55, 8: 1.55, 9: 1.85, 10: 1.40, 11: 1.05, 12: 1.25, 13: 1.30,
        14: 1.05, 15: 1.15, 16: 1.10, 17: 0.95, 18: 0.85, 19: 0.65, 20: 0.45, 21: 0.30,
    }

    orders_rows = []
    lines_rows = []
    mods_rows = []
    kds_rows = []

    drink_titles = [m[0] for m in MENU_ITEMS]
    drink_probs = np.array([m[3] for m in MENU_ITEMS])
    drink_probs = drink_probs / drink_probs.sum()
    drink_meta = {m[0]: m for m in MENU_ITEMS}
    pastry_meta = {p[0]: p for p in PASTRY_ITEMS}

    size_titles = [s[0] for s in SIZES]
    size_probs = [s[2] for s in SIZES]
    size_price = {s[0]: s[1] for s in SIZES}

    milk_titles = [m[0] for m in MILKS]
    milk_probs = [m[2] for m in MILKS]
    milk_price = {m[0]: m[1] for m in MILKS}

    payment_methods = ["CASH", "EXTERNAL_CARD", "EXTERNAL_QR"]
    payment_probs = [0.34, 0.44, 0.22]

    for day_offset in range(days):
        cur_day = start_day + timedelta(days=day_offset)
        dow = cur_day.weekday()
        is_weekend = 1 if dow >= 5 else 0
        is_holiday = 1 if (cur_day.month, cur_day.day) in HOLIDAY_DATES else 0

        for hour, base_w in hour_weights.items():
            ts_hour = cur_day + timedelta(hours=hour)
            w = weather_lookup.get(ts_hour, {"temp_c": 15.0, "precip_mm": 0.0, "weather_condition": "Clear"})
            temp_c = float(w["temp_c"])
            precip_mm = float(w["precip_mm"])

            # Realistic demand multipliers
            mult = base_w * 28.0
            if is_weekend:
                mult *= 0.72 if hour < 10 else 1.28
            if is_holiday:
                mult *= 1.24
            if temp_c < 6.0 or precip_mm > 0.3:
                mult *= 1.12  # cozy indoor coffee bump
            elif temp_c > 26.0:
                mult *= 1.06

            n_orders = int(rng.poisson(max(3.0, mult)))
            # Barista staffing: 1 early/late, 2 normal, 3 during rush
            if 8 <= hour <= 10 or 12 <= hour <= 14:
                active_baristas = 3 if n_orders >= 42 else 2
            elif hour >= 20 or hour == 7:
                active_baristas = 1
            else:
                active_baristas = 2

            # Spread orders inside the hour and simulate queue depth
            minutes = np.sort(rng.uniform(0, 3599, size=n_orders))
            active_ready_times: list[float] = []

            for sec in minutes:
                placed_ts = ts_hour + timedelta(seconds=float(sec))
                # Prune tickets finished before placed_ts
                t_epoch = placed_ts.timestamp()
                active_ready_times = [rt for rt in active_ready_times if rt > t_epoch]
                queue_depth = min(16, len(active_ready_times))

                order_id = str(uuid.uuid4())
                order_total = 0.0
                line_no = 0
                total_item_qty = 0
                modifier_complexity = 0

                # Pick primary drink (or rarely pastry-only)
                if rng.random() < 0.92:
                    # Slight temperature shift in drink selection
                    probs = drink_probs.copy()
                    if 8 <= hour <= 10:
                        probs[drink_titles.index("Флэт Уайт")] *= 1.35
                        probs[drink_titles.index("Капучино")] *= 1.20
                    if temp_c > 23.0:
                        probs[drink_titles.index("Матча латте")] *= 1.45
                        probs[drink_titles.index("Раф")] *= 0.80
                    probs /= probs.sum()

                    drink = str(rng.choice(drink_titles, p=probs))
                    _, cat, base_p, _, has_size, has_milk, has_syrup, _ = drink_meta[drink]
                    qty = 2 if rng.random() < 0.14 else 1

                    selected_mods: list[tuple[str, str, float]] = []
                    if has_size:
                        sz = str(rng.choice(size_titles, p=size_probs))
                        selected_mods.append(("Размер", sz, size_price[sz]))
                    if has_milk:
                        m_probs = list(milk_probs)
                        if drink == "Флэт Уайт" and 8 <= hour <= 10:
                            # Morning oat flat white crowd
                            m_probs = [0.34, 0.46, 0.10, 0.06, 0.04]
                        mlk = str(rng.choice(milk_titles, p=m_probs))
                        if mlk != "Обычное":
                            selected_mods.append(("Молоко", mlk, milk_price[mlk]))
                    if has_syrup and rng.random() < 0.24:
                        syr = SYRUPS[int(rng.integers(0, len(SYRUPS)))]
                        selected_mods.append(("Сироп", syr[0], syr[1]))
                    if cat == "Кофе" and rng.random() < 0.12:
                        selected_mods.append(("Добавки", "Доп. шот", 50.0))

                    unit_price = base_p + sum(m[2] for m in selected_mods)
                    line_total = round(unit_price * qty, 2)
                    line_id = str(uuid.uuid4())
                    line_no += 1
                    total_item_qty += qty
                    order_total += line_total

                    lines_rows.append({
                        "order_line_id": line_id,
                        "order_id": order_id,
                        "menu_item_id": item_uuid(drink),
                        "item_title": drink,
                        "category": cat,
                        "quantity": qty,
                        "unit_price": unit_price,
                        "line_total": line_total,
                        "placed_at": placed_ts,
                    })
                    for grp, opt, delta in selected_mods:
                        mods_rows.append({
                            "order_line_id": line_id,
                            "order_id": order_id,
                            "group_title": grp,
                            "option_title": opt,
                            "price_delta": delta,
                        })
                        if opt not in ("S", "M", "L"):
                            modifier_complexity += 1

                    # Association rules baked into co-occurrences
                    has_oat = any(opt == "Овсяное" for _, opt, _ in selected_mods)
                    paired_pastry = None
                    if drink == "Флэт Уайт" and has_oat and 8 <= hour <= 10 and rng.random() < 0.44:
                        paired_pastry = "Миндальный круассан"
                    elif drink in ("Капучино", "Латте") and rng.random() < 0.34:
                        paired_pastry = "Круассан"
                    elif drink in ("Раф", "Матча латте") and 13 <= hour <= 19 and rng.random() < 0.38:
                        paired_pastry = "Чизкейк"
                    elif drink == "Американо" and rng.random() < 0.26:
                        paired_pastry = "Круассан"
                    elif rng.random() < 0.10:
                        paired_pastry = PASTRY_ITEMS[int(rng.integers(0, len(PASTRY_ITEMS)))][0]

                    # Occasional second drink in group orders
                    if rng.random() < 0.16:
                        d2 = str(rng.choice(["Капучино", "Латте", "Американо", "Эспрессо"]))
                        _, c2, bp2, _, hs2, hm2, _, _ = drink_meta[d2]
                        smods2 = []
                        if hs2:
                            smods2.append(("Размер", "M", 40.0))
                        if hm2 and rng.random() < 0.25:
                            smods2.append(("Молоко", "Овсяное", 45.5))
                        up2 = bp2 + sum(m[2] for m in smods2)
                        lid2 = str(uuid.uuid4())
                        line_no += 1
                        total_item_qty += 1
                        order_total += up2
                        lines_rows.append({
                            "order_line_id": lid2,
                            "order_id": order_id,
                            "menu_item_id": item_uuid(d2),
                            "item_title": d2,
                            "category": c2,
                            "quantity": 1,
                            "unit_price": up2,
                            "line_total": up2,
                            "placed_at": placed_ts,
                        })
                        for grp, opt, delta in smods2:
                            mods_rows.append({
                                "order_line_id": lid2,
                                "order_id": order_id,
                                "group_title": grp,
                                "option_title": opt,
                                "price_delta": delta,
                            })
                            if opt not in ("S", "M", "L"):
                                modifier_complexity += 1

                    if paired_pastry:
                        p_title, p_cat, p_price = pastry_meta[paired_pastry]
                        p_qty = 1 if rng.random() < 0.90 else 2
                        p_lid = str(uuid.uuid4())
                        line_no += 1
                        total_item_qty += p_qty
                        order_total += p_price * p_qty
                        lines_rows.append({
                            "order_line_id": p_lid,
                            "order_id": order_id,
                            "menu_item_id": item_uuid(p_title),
                            "item_title": p_title,
                            "category": p_cat,
                            "quantity": p_qty,
                            "unit_price": p_price,
                            "line_total": round(p_price * p_qty, 2),
                            "placed_at": placed_ts,
                        })
                else:
                    p_title, p_cat, p_price = PASTRY_ITEMS[int(rng.integers(0, len(PASTRY_ITEMS)))]
                    p_qty = 1 if rng.random() < 0.85 else 2
                    p_lid = str(uuid.uuid4())
                    line_no = 1
                    total_item_qty = p_qty
                    order_total = round(p_price * p_qty, 2)
                    lines_rows.append({
                        "order_line_id": p_lid,
                        "order_id": order_id,
                        "menu_item_id": item_uuid(p_title),
                        "item_title": p_title,
                        "category": p_cat,
                        "quantity": p_qty,
                        "unit_price": p_price,
                        "line_total": order_total,
                        "placed_at": placed_ts,
                    })

                # Realistic KDS prep duration (seconds)
                queue_wait = 44.0 * (queue_depth / active_baristas)
                prep_work = 48.0 + 34.0 * total_item_qty + 22.0 * modifier_complexity
                noise = float(rng.normal(0, 18.0))
                prep_seconds = max(35.0, round(queue_wait + prep_work + noise, 1))
                start_delay = max(12.0, round(queue_wait * 0.65 + float(rng.uniform(8, 25)), 1))
                if start_delay >= prep_seconds:
                    start_delay = round(prep_seconds * 0.45, 1)

                preparing_ts = placed_ts + timedelta(seconds=start_delay)
                ready_ts = placed_ts + timedelta(seconds=prep_seconds)
                active_ready_times.append(ready_ts.timestamp())

                orders_rows.append({
                    "order_id": order_id,
                    "placed_at": placed_ts,
                    "business_date": placed_ts.date(),
                    "hour_of_day": hour,
                    "day_of_week": dow,
                    "is_weekend": is_weekend,
                    "is_holiday": is_holiday,
                    "record_status": "RECORDED",
                    "payment_method": str(rng.choice(payment_methods, p=payment_probs)),
                    "total": round(order_total, 2),
                    "source": "SYNTHETIC",
                })
                kds_rows.append({
                    "order_id": order_id,
                    "placed_at": placed_ts,
                    "preparing_at": preparing_ts,
                    "ready_at": ready_ts,
                    "prep_seconds": prep_seconds,
                    "queue_depth": queue_depth,
                    "active_baristas": active_baristas,
                    "line_count": line_no,
                    "total_item_qty": total_item_qty,
                    "modifier_complexity": modifier_complexity,
                    "hour_of_day": hour,
                    "source": "SYNTHETIC",
                })

    orders_df = pd.DataFrame(orders_rows)
    lines_df = pd.DataFrame(lines_rows)
    mods_df = pd.DataFrame(mods_rows)
    kds_df = pd.DataFrame(kds_rows)

    orders_df.to_parquet(out_dir / "orders.parquet", index=False)
    lines_df.to_parquet(out_dir / "order_lines.parquet", index=False)
    mods_df.to_parquet(out_dir / "order_line_modifiers.parquet", index=False)
    kds_df.to_parquet(out_dir / "kds_transitions.parquet", index=False)
    weather_df.to_parquet(out_dir / "weather_hourly.parquet", index=False)

    print(
        f"Generated Parquet DWH in {out_dir}:\n"
        f"  orders:               {len(orders_df):,}\n"
        f"  order_lines:          {len(lines_df):,}\n"
        f"  order_line_modifiers: {len(mods_df):,}\n"
        f"  kds_transitions:      {len(kds_df):,}\n"
        f"  weather_hourly:       {len(weather_df):,}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate synthetic BrewFlow Parquet DWH")
    parser.add_argument("--days", type=int, default=180)
    parser.add_argument("--seed", type=int, default=2026)
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent / "data" / "parquet")
    args = parser.parse_args()
    generate_dataset(days=args.days, seed=args.seed, out_dir=args.out)


if __name__ == "__main__":
    main()
