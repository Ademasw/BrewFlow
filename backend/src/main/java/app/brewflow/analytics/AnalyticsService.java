package app.brewflow.analytics;

import app.brewflow.analytics.AnalyticsViews.AdHocGroupBy;
import app.brewflow.analytics.AnalyticsViews.AdHocReportResponse;
import app.brewflow.analytics.AnalyticsViews.AdHocRequest;
import app.brewflow.analytics.AnalyticsViews.AdHocRow;
import app.brewflow.analytics.AnalyticsViews.AnalyticsOverview;
import app.brewflow.analytics.AnalyticsViews.DemandForecast;
import app.brewflow.analytics.AnalyticsViews.HourlyStat;
import app.brewflow.analytics.AnalyticsViews.ModelRunSummary;
import app.brewflow.analytics.AnalyticsViews.TopItemStat;
import app.brewflow.analytics.AnalyticsViews.UpsellRuleRow;
import app.brewflow.common.ApiException;
import app.brewflow.common.BrewFlowProperties;
import app.brewflow.common.Json;
import app.brewflow.common.TimeConfig.TimeSource;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AnalyticsService {

    private static final String NOT_CONFIRMED_VOID =
            "not exists (select 1 from order_correction v where v.order_id = o.id and v.external_action_state = 'CONFIRMED')";

    private final JdbcClient jdbc;
    private final Json json;
    private final TimeSource time;
    private final BrewFlowProperties props;

    public AnalyticsService(JdbcClient jdbc, Json json, TimeSource time, BrewFlowProperties props) {
        this.jdbc = jdbc;
        this.json = json;
        this.time = time;
        this.props = props;
    }

    @Transactional(readOnly = true)
    public AnalyticsOverview overview() {
        record Totals(long count, double rev, double avg) {
        }
        Totals totals = jdbc.sql("select count(*), coalesce(sum(o.total), 0)::double precision, "
                        + "coalesce(avg(o.total), 0)::double precision from orders o where " + NOT_CONFIRMED_VOID)
                .query((rs, n) -> new Totals(rs.getLong(1), rs.getDouble(2), rs.getDouble(3)))
                .single();

        String tz = props.timezone().getId();
        List<HourlyStat> hourly = jdbc.sql("""
                        select lpad(hr_num::text, 2, '0') || ':00' as hr,
                               count(*)::bigint,
                               coalesce(sum(total), 0)::double precision
                        from (
                            select extract(hour from o.placed_at at time zone :tz)::int as hr_num, o.total
                            from orders o
                            where\s""" + NOT_CONFIRMED_VOID + """
                        ) q
                        group by hr_num
                        order by hr_num""")
                .param("tz", tz)
                .query((rs, n) -> new HourlyStat(rs.getString(1), rs.getLong(2), rs.getDouble(3)))
                .list();

        List<TopItemStat> topItems = jdbc.sql(
                        "select min(l.item_title) as title, coalesce(min(c.title), 'Other') as cat, "
                                + "sum(l.quantity)::bigint as qty, coalesce(sum(l.line_total), 0)::double precision as rev "
                                + "from order_line l join orders o on o.id = l.order_id "
                                + "left join menu_item m on m.id = l.menu_item_id "
                                + "left join category c on c.id = m.category_id "
                                + "where " + NOT_CONFIRMED_VOID + " "
                                + "group by l.menu_item_id order by qty desc, rev desc limit 10")
                .query((rs, n) -> new TopItemStat(rs.getString(1), rs.getString(2), rs.getLong(3), rs.getDouble(4)))
                .list();

        List<DemandForecast> forecasts = jdbc.sql("""
                        select f.id, f.forecast_block_start, f.forecast_block_end, f.ingredient_code,
                               f.ingredient_title, f.unit, f.predicted_demand::double precision,
                               s.current_stock::double precision, s.low_threshold::double precision,
                               f.weather_temp_c, f.weather_condition, f.is_holiday, f.model_name, f.trained_at
                        from ml_demand_forecast f
                        join ingredient_stock s on s.code = f.ingredient_code
                        order by f.hours_until_depletion asc, f.ingredient_code""")
                .query((rs, n) -> {
                    double predicted = rs.getDouble(7);
                    double stock = rs.getDouble(8);
                    double threshold = rs.getDouble(9);
                    double hourlyRate = Math.max(0.01, predicted / 4.0);
                    double hoursLeft = Math.round((stock / hourlyRate) * 100.0) / 100.0;
                    OffsetDateTime start = rs.getObject(2, OffsetDateTime.class);
                    OffsetDateTime depletion = start.plusSeconds(Math.round(hoursLeft * 3600.0));
                    boolean low = (stock - predicted) <= threshold || hoursLeft <= 6.0;
                    return new DemandForecast(
                            rs.getObject(1, UUID.class), start, rs.getObject(3, OffsetDateTime.class),
                            rs.getString(4), rs.getString(5), rs.getString(6), predicted, stock, threshold,
                            depletion, hoursLeft, low, rs.getDouble(10), rs.getString(11),
                            rs.getBoolean(12), rs.getString(13), rs.getObject(14, OffsetDateTime.class));
                })
                .list();

        List<UpsellRuleRow> rules = jdbc.sql("""
                        select id, antecedent_label, consequent_title, time_window,
                               support, confidence, lift, sample_count, trained_at
                        from ml_upsell_rule
                        order by confidence desc, lift desc
                        limit 25""")
                .query((rs, n) -> new UpsellRuleRow(
                        rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3), rs.getString(4),
                        rs.getDouble(5), rs.getDouble(6), rs.getDouble(7), rs.getInt(8),
                        rs.getObject(9, OffsetDateTime.class)))
                .list();

        List<ModelRunSummary> runs = jdbc.sql("""
                        select distinct on (model_key) id, model_key, algorithm, dataset_rows,
                               metrics_json::text, parquet_path, trained_at
                        from ml_model_run
                        order by model_key, trained_at desc""")
                .query((rs, n) -> {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> metrics = json.read(rs.getString(5), Map.class);
                    return new ModelRunSummary(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                            rs.getInt(4), metrics, rs.getString(6), rs.getObject(7, OffsetDateTime.class));
                })
                .list();

        return new AnalyticsOverview(
                totals.count(),
                totals.rev(),
                totals.avg(),
                forecasts,
                rules,
                hourly,
                topItems,
                runs);
    }

    @Transactional
    public void updateStock(String code, BigDecimal currentStock, BigDecimal lowThreshold) {
        if (currentStock != null && currentStock.signum() < 0) {
            throw ApiException.invalid("currentStock", "Stock must be non-negative.");
        }
        if (lowThreshold != null && lowThreshold.signum() < 0) {
            throw ApiException.invalid("lowThreshold", "Threshold must be non-negative.");
        }
        int updated = jdbc.sql("""
                        update ingredient_stock
                        set current_stock = coalesce(:stock, current_stock),
                            low_threshold = coalesce(:thresh, low_threshold),
                            updated_at = :now
                        where code = :code""")
                .param("stock", currentStock)
                .param("thresh", lowThreshold)
                .param("now", time.now())
                .param("code", code)
                .update();
        if (updated == 0) {
            throw ApiException.notFound();
        }
        jdbc.sql("""
                        update ml_demand_forecast f
                        set current_stock = s.current_stock,
                            hours_until_depletion = round((s.current_stock / greatest(f.predicted_demand / 4.0, 0.01))::numeric, 2)::double precision,
                            recommend_low_stock = ((s.current_stock - f.predicted_demand) <= s.low_threshold
                                or (s.current_stock / greatest(f.predicted_demand / 4.0, 0.01)) <= 6.0)
                        from ingredient_stock s
                        where f.ingredient_code = s.code and s.code = :code""")
                .param("code", code)
                .update();
    }

    @Transactional(readOnly = true)
    public AdHocReportResponse adHocReport(AdHocRequest req) {
        if (req == null || req.fromDate() == null || req.toDate() == null || req.groupBy() == null) {
            throw ApiException.invalid("adHoc", "fromDate, toDate, and groupBy are required.");
        }
        if (req.fromDate().isAfter(req.toDate())) {
            throw ApiException.invalid("fromDate", "fromDate must be on or before toDate.");
        }
        String tz = props.timezone().getId();
        String groupKeyExpr;
        String labelExpr;
        String orderByExpr;
        switch (req.groupBy()) {
            case HOUR -> {
                groupKeyExpr = "extract(hour from base.placed_at at time zone :tz)::int::text";
                labelExpr = "lpad(extract(hour from base.placed_at at time zone :tz)::int::text, 2, '0') || ':00'";
                orderByExpr = "gkey::int asc";
            }
            case DAY -> {
                groupKeyExpr = "base.business_date::text";
                labelExpr = "base.business_date::text";
                orderByExpr = "gkey asc";
            }
            case DAY_OF_WEEK -> {
                groupKeyExpr = "extract(isodow from base.business_date)::int::text";
                labelExpr = "to_char(base.business_date, 'Dy')";
                orderByExpr = "gkey::int asc";
            }
            case CATEGORY -> {
                groupKeyExpr = "coalesce(base.category_id::text, 'none')";
                labelExpr = "coalesce(base.cat_title, 'Other')";
                orderByExpr = "revenue desc, label asc";
            }
            case ITEM -> {
                groupKeyExpr = "base.menu_item_id::text";
                labelExpr = "base.item_title";
                orderByExpr = "item_qty desc, revenue desc";
            }
            case PAYMENT_METHOD -> {
                groupKeyExpr = "base.method";
                labelExpr = "base.method";
                orderByExpr = "revenue desc";
            }
            case PREP_STATUS -> {
                groupKeyExpr = "base.prep_status";
                labelExpr = "base.prep_status";
                orderByExpr = "order_count desc";
            }
            default -> throw ApiException.invalid("groupBy", "Unsupported groupBy.");
        }

        StringBuilder where = new StringBuilder("o.business_date between :fromDate and :toDate");
        Map<String, Object> params = new LinkedHashMap<>();
        params.put("tz", tz);
        params.put("fromDate", req.fromDate());
        params.put("toDate", req.toDate());

        if (!req.includeTraining()) {
            where.append(" and o.record_status <> 'TRAINING' and p.method <> 'TRAINING'");
        }
        if (req.excludeConfirmedVoids()) {
            where.append(" and ").append(NOT_CONFIRMED_VOID);
        }
        if (req.paymentMethod() != null && !req.paymentMethod().isBlank()) {
            where.append(" and p.method = :method");
            params.put("method", req.paymentMethod().trim());
        }
        if (req.categoryId() != null) {
            where.append(" and m.category_id = :catId");
            params.put("catId", req.categoryId());
        }

        String sql = """
                with line_mods as (
                    select order_line_id, count(*)::bigint as mod_cnt
                    from order_line_modifier
                    group by order_line_id
                ),
                base as (
                    select o.id as oid, o.business_date, o.placed_at, o.prep_status,
                           p.method, l.menu_item_id, l.item_title, l.quantity, l.line_total,
                           m.category_id, c.title as cat_title,
                           coalesce(lm.mod_cnt, 0) as mod_cnt
                    from orders o
                    join payment_record p on p.order_id = o.id
                    join order_line l on l.order_id = o.id
                    left join menu_item m on m.id = l.menu_item_id
                    left join category c on c.id = m.category_id
                    left join line_mods lm on lm.order_line_id = l.id
                    where %s
                )
                select gkey,
                       min(raw_label) as label,
                       count(distinct oid)::bigint as order_count,
                       coalesce(sum(quantity), 0)::bigint as item_qty,
                       coalesce(sum(line_total), 0)::double precision as revenue,
                       case when count(distinct oid) > 0
                           then (coalesce(sum(line_total), 0) / count(distinct oid))::double precision
                           else 0.0 end as avg_ticket,
                       coalesce(sum(mod_cnt), 0)::bigint as modifier_cnt
                from (
                    select %s as gkey, %s as raw_label, base.*
                    from base
                ) q
                group by gkey
                order by %s
                """.formatted(where.toString(), groupKeyExpr, labelExpr, orderByExpr);

        List<AdHocRow> rows = jdbc.sql(sql)
                .params(params)
                .query((rs, n) -> new AdHocRow(
                        rs.getString(1),
                        rs.getString(2),
                        rs.getLong(3),
                        rs.getLong(4),
                        rs.getDouble(5),
                        rs.getDouble(6),
                        rs.getLong(7)))
                .list();

        long totalOrders = rows.stream().mapToLong(AdHocRow::orderCount).sum();
        if (req.groupBy() == AdHocGroupBy.CATEGORY || req.groupBy() == AdHocGroupBy.ITEM) {
            totalOrders = jdbc.sql("select count(distinct o.id) from orders o join payment_record p on p.order_id = o.id "
                            + "left join order_line l on l.order_id = o.id left join menu_item m on m.id = l.menu_item_id where " + where)
                    .params(params)
                    .query(Long.class)
                    .single();
        }
        long totalItems = rows.stream().mapToLong(AdHocRow::itemQuantity).sum();
        double totalRevenue = rows.stream().mapToDouble(AdHocRow::revenue).sum();
        double avgTicket = totalOrders > 0 ? totalRevenue / totalOrders : 0.0;

        return new AdHocReportResponse(
                time.now(),
                req.fromDate(),
                req.toDate(),
                req.groupBy(),
                totalOrders,
                totalItems,
                totalRevenue,
                avgTicket,
                rows);
    }

    public AnalyticsOverview retrainPipeline() {
        Path root = Path.of("..").toAbsolutePath().normalize();
        Path script = root.resolve("analytics/run_pipeline.py");
        if (!Files.exists(script)) {
            script = Path.of("analytics/run_pipeline.py").toAbsolutePath().normalize();
            root = script.getParent().getParent();
        }
        if (!Files.exists(script)) {
            throw ApiException.invalid("pipeline", "analytics/run_pipeline.py was not found.");
        }
        Path winPy = root.resolve("analytics/.venv/Scripts/python.exe");
        Path unixPy = root.resolve("analytics/.venv/bin/python");
        String pythonExe = Files.exists(winPy) ? winPy.toString() : (Files.exists(unixPy) ? unixPy.toString() : "python");
        try {
            ProcessBuilder pb = new ProcessBuilder(pythonExe, script.toString());
            pb.directory(root.toFile());
            pb.redirectErrorStream(true);
            Process p = pb.start();
            String output = new String(p.getInputStream().readAllBytes());
            if (!p.waitFor(180, TimeUnit.SECONDS)) {
                p.destroyForcibly();
                throw ApiException.invalid("pipeline", "PySpark training timed out after 180s.");
            }
            if (p.exitValue() != 0) {
                throw ApiException.invalid("pipeline", "PySpark training failed: " + output.substring(0, Math.min(400, output.length())));
            }
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw ApiException.invalid("pipeline", "Failed to run PySpark pipeline: " + e.getMessage());
        }
        return overview();
    }
}
