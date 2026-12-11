"""End-to-end BrewFlow Parquet DWH & PySpark MLlib pipeline runner.

1. Ensures synthetic Parquet history exists (generates 180 days if missing).
2. Exports updated live orders/lines/KDS transitions from PostgreSQL into Parquet.
3. Trains FPGrowth, GBTRegressor, and LinearRegression/RF in PySpark MLlib and
   updates PostgreSQL serving tables.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from etl_postgres_to_parquet import default_dsn, export_postgres_to_parquet
from generate_synthetic_data import generate_dataset
from train_spark_models import main as train_main


def main() -> None:
    parser = argparse.ArgumentParser(description="Run BrewFlow Parquet DWH + PySpark ML pipeline")
    parser.add_argument("--days", type=int, default=180)
    parser.add_argument("--dsn", default=default_dsn())
    parser.add_argument("--skip-db", action="store_true")
    args = parser.parse_args()

    root = Path(__file__).resolve().parent
    parquet_dir = root / "data" / "parquet"
    if not (parquet_dir / "orders.parquet").exists():
        generate_dataset(days=args.days, seed=2026, out_dir=parquet_dir)

    if not args.skip_db:
        export_postgres_to_parquet(args.dsn, parquet_dir)

    import sys

    sys.argv = [
        "train_spark_models.py",
        "--parquet-dir",
        str(parquet_dir),
        "--out-dir",
        str(root / "data" / "output"),
        "--dsn",
        args.dsn,
    ]
    if args.skip_db:
        sys.argv.append("--skip-db")
    train_main()


if __name__ == "__main__":
    main()
