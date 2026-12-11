"""Extract live BrewFlow PostgreSQL transactional data into Parquet DWH files.

Reads orders, order_line, order_line_modifier, payment_record, and menu categories
from PostgreSQL and writes them to analytics/data/parquet/live_*.parquet so PySpark
trains on updated live data merged with historical Parquet data.
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

import pandas as pd
import psycopg


def default_dsn() -> str:
    return os.environ.get(
        "BREWFLOW_PG_DSN",
        "host=127.0.0.1 port=55432 dbname=brewflow user=postgres",
    )


def export_postgres_to_parquet(dsn: str, out_dir: Path) -> dict[str, int]:
    out_dir.mkdir(parents=True, exist_ok=True)
    counts: dict[str, int] = {}

    with psycopg.connect(dsn) as conn:
        orders_df = pd.read_sql_query(
            """
            select
                o.id::text as order_id,
                o.placed_at,
                o.business_date,
                extract(hour from o.placed_at)::int as hour_of_day,
                ((extract(isodow from o.placed_at)::int + 6) % 7)::int as day_of_week,
                case when extract(isodow from o.placed_at)::int in (6, 7) then 1 else 0 end as is_weekend,
                0::int as is_holiday,
                o.record_status,
                coalesce(p.method, 'TRAINING') as payment_method,
                o.total::double precision as total,
                'POSTGRES_LIVE'::text as source
            from orders o
            left join payment_record p on p.order_id = o.id
            where not exists (
                select 1 from order_correction c
                where c.order_id = o.id and c.external_action_state = 'CONFIRMED'
            )
            order by o.placed_at
            """,
            conn,
        )
        orders_df["placed_at"] = pd.to_datetime(orders_df["placed_at"], utc=True)
        orders_df.to_parquet(out_dir / "live_orders.parquet", index=False)
        counts["live_orders"] = len(orders_df)

        lines_df = pd.read_sql_query(
            """
            select
                l.id::text as order_line_id,
                l.order_id::text as order_id,
                l.menu_item_id::text as menu_item_id,
                l.item_title,
                coalesce(cat.title, 'Кофе') as category,
                l.quantity::int as quantity,
                l.unit_price::double precision as unit_price,
                l.line_total::double precision as line_total,
                o.placed_at
            from order_line l
            join orders o on o.id = l.order_id
            left join menu_item m on m.id = l.menu_item_id
            left join category cat on cat.id = m.category_id
            where not exists (
                select 1 from order_correction c
                where c.order_id = o.id and c.external_action_state = 'CONFIRMED'
            )
            """,
            conn,
        )
        lines_df["placed_at"] = pd.to_datetime(lines_df["placed_at"], utc=True)
        lines_df.to_parquet(out_dir / "live_order_lines.parquet", index=False)
        counts["live_order_lines"] = len(lines_df)

        mods_df = pd.read_sql_query(
            """
            select
                m.order_line_id::text as order_line_id,
                l.order_id::text as order_id,
                m.group_title,
                m.option_title,
                m.price_delta::double precision as price_delta
            from order_line_modifier m
            join order_line l on l.id = m.order_line_id
            """,
            conn,
        )
        mods_df.to_parquet(out_dir / "live_order_line_modifiers.parquet", index=False)
        counts["live_order_line_modifiers"] = len(mods_df)

    print("PostgreSQL -> Parquet ETL complete:", counts)
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description="Export live PostgreSQL rows to Parquet DWH")
    parser.add_argument("--dsn", default=default_dsn())
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent / "data" / "parquet")
    args = parser.parse_args()
    export_postgres_to_parquet(args.dsn, args.out)


if __name__ == "__main__":
    main()
