package app.brewflow.analytics;

import app.brewflow.analytics.AnalyticsViews.AdHocReportResponse;
import app.brewflow.analytics.AnalyticsViews.AdHocRequest;
import app.brewflow.analytics.AnalyticsViews.AnalyticsOverview;
import app.brewflow.analytics.AnalyticsViews.UpsellSuggestion;
import app.brewflow.order.QuoteService.LineRequest;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Tag(name = "Analytics & ML", description = "PySpark MLlib upsell, demand forecasts, KDS SLA, and live ad-hoc reports")
public class AnalyticsController {

    public record UpsellRequest(@NotNull List<LineRequest> lines) {
    }

    public record StockPatchRequest(BigDecimal currentStock, BigDecimal lowThreshold) {
    }

    private final UpsellService upsell;
    private final AnalyticsService analytics;

    public AnalyticsController(UpsellService upsell, AnalyticsService analytics) {
        this.upsell = upsell;
        this.analytics = analytics;
    }

    @Operation(summary = "Non-blocking FPGrowth upsell suggestions for current POS cart")
    @PostMapping("/api/v1/pos/upsell")
    public List<UpsellSuggestion> suggestUpsell(@Valid @RequestBody UpsellRequest body) {
        return upsell.suggestForCart(body.lines());
    }

    @Operation(summary = "Live analytics overview, PySpark forecasts, FPGrowth rules, and KDS SLA stats (Admin)")
    @GetMapping("/api/v1/admin/analytics/overview")
    public AnalyticsOverview overview() {
        return analytics.overview();
    }

    @Operation(summary = "Update ingredient stock or low threshold and recompute depletion times (Admin)")
    @PatchMapping("/api/v1/admin/analytics/stock/{code}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void updateStock(@PathVariable String code, @RequestBody StockPatchRequest body) {
        analytics.updateStock(code, body.currentStock(), body.lowThreshold());
    }

    @Operation(summary = "Generate a dynamic ad-hoc report from updated PostgreSQL data (Admin)")
    @PostMapping("/api/v1/admin/analytics/ad-hoc")
    public AdHocReportResponse adHoc(@Valid @RequestBody AdHocRequest body) {
        return analytics.adHocReport(body);
    }

    @Operation(summary = "Sync PostgreSQL data into Parquet DWH and retrain PySpark MLlib models (Admin)")
    @PostMapping("/api/v1/admin/analytics/retrain")
    public AnalyticsOverview retrain() {
        return analytics.retrainPipeline();
    }
}
