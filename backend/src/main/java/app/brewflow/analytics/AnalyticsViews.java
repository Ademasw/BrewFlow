package app.brewflow.analytics;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class AnalyticsViews {

    private AnalyticsViews() {
    }

    public record UpsellSuggestion(
            UUID ruleId,
            String antecedentLabel,
            UUID suggestedItemId,
            String suggestedTitle,
            String suggestedPrice,
            double confidence,
            double lift,
            String reason) {
    }

    public record DemandForecast(
            UUID id,
            OffsetDateTime forecastBlockStart,
            OffsetDateTime forecastBlockEnd,
            String ingredientCode,
            String ingredientTitle,
            String unit,
            double predictedDemand,
            double currentStock,
            double lowThreshold,
            OffsetDateTime estimatedDepletionAt,
            double hoursUntilDepletion,
            boolean recommendLowStock,
            double weatherTempC,
            String weatherCondition,
            boolean isHoliday,
            String modelName,
            OffsetDateTime trainedAt) {
    }

    public record UpsellRuleRow(
            UUID id,
            String antecedentLabel,
            String consequentTitle,
            String timeWindow,
            double support,
            double confidence,
            double lift,
            int sampleCount,
            OffsetDateTime trainedAt) {
    }

    public record HourlyStat(String hourLabel, long orderCount, double revenue) {
    }

    public record TopItemStat(String title, String category, long quantity, double revenue) {
    }

    public record ModelRunSummary(
            UUID id,
            String modelKey,
            String algorithm,
            int datasetRows,
            Map<String, Object> metrics,
            String parquetPath,
            OffsetDateTime trainedAt) {
    }

    public record AnalyticsOverview(
            long liveOrderCount,
            double liveRevenueTotal,
            double liveAvgTicket,
            List<DemandForecast> forecasts,
            List<UpsellRuleRow> upsellRules,
            List<HourlyStat> hourlyStats,
            List<TopItemStat> topItems,
            List<ModelRunSummary> modelRuns) {
    }

    public enum AdHocGroupBy {
        HOUR, DAY, DAY_OF_WEEK, CATEGORY, ITEM, PAYMENT_METHOD, PREP_STATUS
    }

    public record AdHocRequest(
            LocalDate fromDate,
            LocalDate toDate,
            AdHocGroupBy groupBy,
            UUID categoryId,
            String paymentMethod,
            boolean includeTraining,
            boolean excludeConfirmedVoids) {
    }

    public record AdHocRow(
            String groupKey,
            String label,
            long orderCount,
            long itemQuantity,
            double revenue,
            double avgTicket,
            long modifierCount) {
    }

    public record AdHocReportResponse(
            OffsetDateTime generatedAt,
            LocalDate fromDate,
            LocalDate toDate,
            AdHocGroupBy groupBy,
            long totalOrders,
            long totalItems,
            double totalRevenue,
            double avgTicket,
            List<AdHocRow> rows) {
    }
}
