export type UpsellSuggestion = {
  ruleId: string;
  antecedentLabel: string;
  suggestedItemId: string;
  suggestedTitle: string;
  suggestedPrice: string;
  confidence: number;
  lift: number;
  reason: string;
};

export type DemandForecast = {
  id: string;
  forecastBlockStart: string;
  forecastBlockEnd: string;
  ingredientCode: string;
  ingredientTitle: string;
  unit: string;
  predictedDemand: number;
  currentStock: number;
  lowThreshold: number;
  estimatedDepletionAt: string | null;
  hoursUntilDepletion: number;
  recommendLowStock: boolean;
  weatherTempC: number;
  weatherCondition: string;
  isHoliday: boolean;
  modelName: string;
  trainedAt: string;
};

export type ModelRunSummary = {
  id: string;
  modelKey: string;
  algorithm: string;
  datasetRows: number;
  metrics: Record<string, unknown>;
  parquetPath: string;
  trainedAt: string;
};

export type UpsellRuleRow = {
  id: string;
  antecedentLabel: string;
  consequentTitle: string;
  timeWindow: string;
  support: number;
  confidence: number;
  lift: number;
  sampleCount: number;
  trainedAt: string;
};

export type HourlyStat = {
  hourLabel: string;
  orderCount: number;
  revenue: number;
};

export type TopItemStat = {
  title: string;
  category: string;
  quantity: number;
  revenue: number;
};

export type AnalyticsOverview = {
  liveOrderCount: number;
  liveRevenueTotal: number;
  liveAvgTicket: number;
  forecasts: DemandForecast[];
  upsellRules: UpsellRuleRow[];
  hourlyStats: HourlyStat[];
  topItems: TopItemStat[];
  modelRuns: ModelRunSummary[];
};

export type AdHocGroupBy =
  | "HOUR"
  | "DAY"
  | "DAY_OF_WEEK"
  | "CATEGORY"
  | "ITEM"
  | "PAYMENT_METHOD"
  | "PREP_STATUS";

export type AdHocRequest = {
  fromDate: string;
  toDate: string;
  groupBy: AdHocGroupBy;
  categoryId?: string | null;
  paymentMethod?: string | null;
  includeTraining: boolean;
  excludeConfirmedVoids: boolean;
};

export type AdHocRow = {
  groupKey: string;
  label: string;
  orderCount: number;
  itemQuantity: number;
  revenue: number;
  avgTicket: number;
  modifierCount: number;
};

export type AdHocReportResponse = {
  generatedAt: string;
  fromDate: string;
  toDate: string;
  groupBy: AdHocGroupBy;
  totalOrders: number;
  totalItems: number;
  totalRevenue: number;
  avgTicket: number;
  rows: AdHocRow[];
};
