# BrewFlow Analytics & PySpark MLlib Pipeline

This directory implements BrewFlow's Parquet Data Warehouse (DWH) and PySpark MLlib training pipeline for:

1. **POS Upsell & "Frequently Bought Together" (`pyspark.ml.fpm.FPGrowth`)**
   - Groups historical `order_lines` and key modifiers (e.g., `Флэт Уайт + Овсяное`) by `order_id` and time-of-day window (`MORNING_08_10`, `MIDDAY_10_14`, `AFTERNOON_14_18`, `ALL_DAY`).
   - Stores mined association rules in `analytics/data/output/upsell_rules.parquet` and PostgreSQL `ml_upsell_rule`.
   - Served non-blockingly in `POST /api/v1/pos/upsell` and `POST /api/v1/orders/quotes`.

2. **Hourly Drink & Ingredient Demand Forecasting (`pyspark.ml.regression.GBTRegressor` & `RandomForestRegressor`)**
   - Aggregates `order_lines` and `order_line_modifiers` joined with hourly weather (`Open-Meteo` API with seasonal fallback) and holiday flags.
   - Predicts next 4-hour shift block demand for `whole_milk_l`, `oat_milk_l`, `soy_milk_l`, `espresso_shots`, and `pastries_pcs`.
   - Computes stock depletion times against PostgreSQL `ingredient_stock` and surfaces alerts on `/admin/menu` and `/admin/reports`.

3. **Live Graphs, Stats & Dynamic Ad-Hoc Reports**
   - `GET /api/v1/admin/analytics/overview` & `POST /api/v1/admin/analytics/ad-hoc` query live updated PostgreSQL data for real-time charts, custom groupings, filters, and CSV export.

## Running locally

```powershell
# 1. Create Python 3.12 virtualenv and install dependencies
py -3.12 -m venv analytics\.venv
analytics\.venv\Scripts\python.exe -m pip install -r analytics\requirements.txt

# 2. Generate 180-day synthetic Parquet DWH, merge live PostgreSQL orders, and train both PySpark models
analytics\.venv\Scripts\python.exe analytics\run_pipeline.py
```

Or click **"Sync Parquet DWH & Retrain ML"** inside `/admin/reports` (which calls `POST /api/v1/admin/analytics/retrain`).
