-- V5: ML analytics serving tables and ingredient stock tracking.

create table ingredient_stock (
    code          text primary key,
    title         text           not null,
    unit          text           not null,
    current_stock numeric(12, 2) not null check (current_stock >= 0),
    low_threshold numeric(12, 2) not null check (low_threshold >= 0),
    updated_at    timestamptz    not null default now()
);

insert into ingredient_stock (code, title, unit, current_stock, low_threshold) values
    ('whole_milk_l', 'Whole Milk (Молоко обычное)', 'L', 18.00, 4.00),
    ('oat_milk_l', 'Oat Milk (Овсяное молоко)', 'L', 7.50, 3.00),
    ('soy_milk_l', 'Soy & Almond Milk (Соевое/Миндальное)', 'L', 6.00, 2.00),
    ('espresso_shots', 'Espresso Shots (Эспрессо шоты)', 'shots', 420.00, 90.00),
    ('pastries_pcs', 'Pastries (Выпечка)', 'pcs', 35.00, 10.00);

create table ml_upsell_rule (
    id                 uuid primary key,
    antecedent_key     text             not null,
    antecedent_item_id uuid,
    antecedent_label   text             not null,
    consequent_item_id uuid,
    consequent_title   text             not null,
    time_window        text             not null,
    support            double precision not null,
    confidence         double precision not null,
    lift               double precision not null,
    sample_count       integer          not null,
    trained_at         timestamptz      not null
);
create index ml_upsell_rule_ant_idx on ml_upsell_rule (lower(antecedent_key), time_window);

create table ml_demand_forecast (
    id                     uuid primary key,
    forecast_block_start   timestamptz      not null,
    forecast_block_end     timestamptz      not null,
    ingredient_code        text             not null references ingredient_stock (code),
    ingredient_title       text             not null,
    unit                   text             not null,
    predicted_demand       numeric(12, 2)   not null,
    current_stock          numeric(12, 2)   not null,
    estimated_depletion_at timestamptz,
    hours_until_depletion  double precision not null,
    recommend_low_stock    boolean          not null,
    weather_temp_c         double precision not null,
    weather_condition      text             not null,
    is_holiday             boolean          not null,
    model_name             text             not null,
    trained_at             timestamptz      not null
);

create table ml_model_run (
    id           uuid primary key,
    model_key    text        not null,
    algorithm    text        not null,
    dataset_rows integer     not null,
    metrics_json jsonb       not null,
    parquet_path text        not null,
    trained_at   timestamptz not null
);
