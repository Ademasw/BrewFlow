package app.brewflow;

import app.brewflow.support.ApiClient;
import app.brewflow.support.ApiClient.Resp;
import app.brewflow.support.IntegrationTest;
import app.brewflow.support.MenuFixture;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

import static app.brewflow.support.MenuFixture.cart;
import static org.assertj.core.api.Assertions.assertThat;

class AnalyticsTest extends IntegrationTest {

    private ApiClient admin;
    private ApiClient cashier;
    private ApiClient barista;
    private MenuFixture menu;

    @BeforeEach
    void setUp() {
        admin = admin();
        cashier = cashier();
        barista = barista();
        menu = MenuFixture.create(admin);
        openShift(admin);
    }

    @Test
    void roleRulesHoldForAnalyticsAndUpsell() {
        assertThat(client().get("/api/v1/admin/analytics/overview").status()).isEqualTo(401);
        assertThat(cashier.get("/api/v1/admin/analytics/overview").status()).isEqualTo(403);
        assertThat(barista.get("/api/v1/admin/analytics/overview").status()).isEqualTo(403);
        assertThat(cashier.post("/api/v1/admin/analytics/ad-hoc", Map.of(
                "fromDate", time.today().toString(),
                "toDate", time.today().toString(),
                "groupBy", "DAY",
                "includeTraining", true,
                "excludeConfirmedVoids", true)).status()).isEqualTo(403);
        assertThat(barista.post("/api/v1/pos/upsell", cart(menu.line("Flat white", 1, "S"))).status()).isEqualTo(403);
    }

    @Test
    void upsellSuggestsWithoutModifyingQuoteTotals() {
        jdbc.sql("""
                        insert into ml_upsell_rule (id, antecedent_key, antecedent_label, consequent_title,
                            time_window, support, confidence, lift, sample_count, trained_at)
                        values (:id1, 'флэт уайт + овсяное', 'Флэт Уайт + Овсяное', 'Croissant',
                            'ALL_DAY', 0.05, 0.42, 1.85, 500, :now),
                               (:id2, 'круассан', 'Круассан', 'Latte',
                            'ALL_DAY', 0.06, 0.55, 1.50, 500, :now)""")
                .param("id1", UUID.randomUUID())
                .param("id2", UUID.randomUUID())
                .param("now", time.now())
                .update();

        Map<String, Object> cartBody = cart(menu.line("Flat white", 1, "S", "Oat"));
        Resp upsell = cashier.post("/api/v1/pos/upsell", cartBody);
        assertThat(upsell.status()).isEqualTo(200);
        assertThat(upsell.body()).hasSize(1);
        assertThat(upsell.body().get(0).path("suggestedTitle").asString()).isEqualTo("Croissant");

        // Once Croissant is added alongside Flat white, do not recommend another Coffee (Latte)
        Map<String, Object> withPastry = cart(menu.line("Flat white", 1, "S", "Oat"), menu.line("Croissant", 1));
        Resp upsellAfter = cashier.post("/api/v1/pos/upsell", withPastry);
        assertThat(upsellAfter.status()).isEqualTo(200);
        assertThat(upsellAfter.body()).isEmpty();

        Resp quote = cashier.post("/api/v1/orders/quotes", cartBody);
        assertThat(quote.status()).isEqualTo(201);
        // Flat white 200 + S 0 + Oat 45.50 = 245.50 (upsell never alters quote total)
        assertThat(quote.text("total")).isEqualTo("245.50");
        assertThat(quote.body().path("suggestedAddOns")).hasSize(1);
    }

    @Test
    void dynamicAdHocReportAndForecastStockReflectLiveUpdates() {
        Resp q1 = cashier.post("/api/v1/orders/quotes", cart(menu.line("Latte", 2, "M", "Oat")));
        cashier.post("/api/v1/orders", Map.of(
                "quoteId", q1.text("quoteId"),
                "paymentMethod", "TRAINING",
                "confirmedExternalAction", true), Map.of("Idempotency-Key", UUID.randomUUID().toString()));

        Resp q2 = cashier.post("/api/v1/orders/quotes", cart(menu.line("Croissant", 1)));
        cashier.post("/api/v1/orders", Map.of(
                "quoteId", q2.text("quoteId"),
                "paymentMethod", "TRAINING",
                "confirmedExternalAction", true), Map.of("Idempotency-Key", UUID.randomUUID().toString()));

        Resp adHocItems = admin.post("/api/v1/admin/analytics/ad-hoc", Map.of(
                "fromDate", time.today().minusDays(1).toString(),
                "toDate", time.today().toString(),
                "groupBy", "ITEM",
                "includeTraining", true,
                "excludeConfirmedVoids", true));
        assertThat(adHocItems.status()).isEqualTo(200);
        assertThat(adHocItems.body().path("totalOrders").asLong()).isEqualTo(2L);
        assertThat(adHocItems.body().path("totalItems").asLong()).isEqualTo(3L);
        JsonNode rows = adHocItems.body().path("rows");
        assertThat(rows).hasSize(2);

        // Excluding TRAINING drops both orders dynamically
        Resp adHocLiveOnly = admin.post("/api/v1/admin/analytics/ad-hoc", Map.of(
                "fromDate", time.today().minusDays(1).toString(),
                "toDate", time.today().toString(),
                "groupBy", "DAY",
                "includeTraining", false,
                "excludeConfirmedVoids", true));
        assertThat(adHocLiveOnly.body().path("totalOrders").asLong()).isZero();

        // Stock update recalculates forecast depletion flag dynamically
        OffsetDateTime now = time.now();
        jdbc.sql("""
                        insert into ml_demand_forecast (id, forecast_block_start, forecast_block_end, ingredient_code,
                            ingredient_title, unit, predicted_demand, current_stock, estimated_depletion_at,
                            hours_until_depletion, recommend_low_stock, weather_temp_c, weather_condition,
                            is_holiday, model_name, trained_at)
                        values (:id, :s, :e, 'oat_milk_l', 'Oat Milk', 'L', 6.0, 20.0, :e, 13.3, false,
                            18.0, 'Clear', false, 'GBTRegressor', :s)""")
                .param("id", UUID.randomUUID())
                .param("s", now)
                .param("e", now.plusHours(4))
                .update();

        Resp patch = admin.patch("/api/v1/admin/analytics/stock/oat_milk_l", Map.of("currentStock", 2.5, "lowThreshold", 3.0));
        assertThat(patch.status()).isEqualTo(204);

        Resp overview = admin.get("/api/v1/admin/analytics/overview");
        assertThat(overview.status()).isEqualTo(200);
        assertThat(overview.body().path("liveOrderCount").asLong()).isEqualTo(2L);
        JsonNode oat = overview.body().path("forecasts").get(0);
        assertThat(oat.path("recommendLowStock").asBoolean()).isTrue();
        assertThat(oat.path("currentStock").asDouble()).isEqualTo(2.5);
    }
}
