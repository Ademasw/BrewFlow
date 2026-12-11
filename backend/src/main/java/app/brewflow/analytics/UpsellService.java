package app.brewflow.analytics;

import app.brewflow.analytics.AnalyticsViews.UpsellSuggestion;
import app.brewflow.common.BrewFlowProperties;
import app.brewflow.common.Money;
import app.brewflow.common.TimeConfig.TimeSource;
import app.brewflow.order.QuoteService.LineRequest;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Non-blocking POS upsell suggestions backed by PySpark MLlib FPGrowth association rules.
 * Never modifies quote totals or blocks order submission.
 */
@Service
public class UpsellService {

    private static final Map<String, String> ALIAS_TO_CANONICAL = Map.ofEntries(
            Map.entry("espresso", "эспрессо"),
            Map.entry("americano", "американо"),
            Map.entry("cappuccino", "капучино"),
            Map.entry("latte", "латте"),
            Map.entry("flat white", "флэт уайт"),
            Map.entry("raf", "раф"),
            Map.entry("black tea", "чёрный чай"),
            Map.entry("matcha latte", "матча латте"),
            Map.entry("croissant", "круассан"),
            Map.entry("almond croissant", "миндальный круассан"),
            Map.entry("cheesecake", "чизкейк"));

    private final JdbcClient jdbc;
    private final TimeSource time;
    private final BrewFlowProperties props;

    public UpsellService(JdbcClient jdbc, TimeSource time, BrewFlowProperties props) {
        this.jdbc = jdbc;
        this.time = time;
        this.props = props;
    }

    @Transactional(readOnly = true)
    public List<UpsellSuggestion> suggestForCart(List<LineRequest> lines) {
        if (lines == null || lines.isEmpty()) {
            return List.of();
        }
        Set<UUID> cartItemIds = new HashSet<>();
        Set<UUID> optionIds = new HashSet<>();
        for (LineRequest line : lines) {
            if (line != null && line.menuItemId() != null) {
                cartItemIds.add(line.menuItemId());
                if (line.optionIds() != null) {
                    optionIds.addAll(line.optionIds());
                }
            }
        }
        if (cartItemIds.isEmpty()) {
            return List.of();
        }

        // Load active menu items to resolve both cart items and available upsell targets
        record MenuRow(UUID id, UUID categoryId, String categoryTitle, String title, BigDecimal basePrice) {
        }
        List<MenuRow> activeItems = jdbc.sql("""
                        select m.id, m.category_id, c.title, m.title, m.base_price
                        from menu_item m
                        join category c on c.id = m.category_id
                        where m.active = true and m.available = true and c.active = true""")
                .query((rs, n) -> new MenuRow(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                        rs.getString(3), rs.getString(4), rs.getBigDecimal(5)))
                .list();

        Map<UUID, MenuRow> byId = new HashMap<>();
        Map<String, MenuRow> byCanonicalTitle = new HashMap<>();
        for (MenuRow row : activeItems) {
            byId.put(row.id(), row);
            byCanonicalTitle.put(canonical(row.title()), row);
        }

        boolean hasOat = false;
        if (!optionIds.isEmpty()) {
            List<String> optTitles = jdbc.sql("select title from modifier_option where id in (:ids)")
                    .param("ids", optionIds)
                    .query(String.class)
                    .list();
            hasOat = optTitles.stream().anyMatch(t -> {
                String low = t.toLowerCase(Locale.ROOT);
                return low.contains("овсян") || low.contains("oat");
            });
        }

        Set<String> antecedentKeys = new HashSet<>();
        Set<UUID> cartCategoryIds = new HashSet<>();
        boolean cartHasDrink = false;
        for (UUID itemId : cartItemIds) {
            MenuRow item = byId.get(itemId);
            if (item == null) {
                continue;
            }
            cartCategoryIds.add(item.categoryId());
            if (isDrinkCategory(item.categoryTitle())) {
                cartHasDrink = true;
            }
            String title = item.title();
            String canon = canonical(title);
            antecedentKeys.add(title.toLowerCase(Locale.ROOT));
            antecedentKeys.add(canon);
            if (hasOat) {
                antecedentKeys.add((title + " + овсяное").toLowerCase(Locale.ROOT));
                antecedentKeys.add((canon + " + овсяное").toLowerCase(Locale.ROOT));
            }
        }
        if (antecedentKeys.isEmpty()) {
            return List.of();
        }

        int hour = time.now().atZoneSameInstant(props.timezone()).getHour();
        String activeWindow = windowForHour(hour);

        record RuleRow(UUID id, String antecedentKey, String antecedentLabel, UUID consequentItemId,
                       String consequentTitle, String timeWindow, double confidence, double lift) {
        }
        List<RuleRow> rules = jdbc.sql("""
                        select id, antecedent_key, antecedent_label, consequent_item_id, consequent_title,
                               time_window, confidence, lift
                        from ml_upsell_rule
                        where time_window in (:win, 'ALL_DAY')
                        order by case when time_window = :win then 0 else 1 end, confidence desc, lift desc
                        limit 60""")
                .param("win", activeWindow)
                .query((rs, n) -> new RuleRow(
                        rs.getObject(1, UUID.class),
                        rs.getString(2),
                        rs.getString(3),
                        rs.getObject(4, UUID.class),
                        rs.getString(5),
                        rs.getString(6),
                        rs.getDouble(7),
                        rs.getDouble(8)))
                .list();

        Map<UUID, UpsellSuggestion> suggestions = new LinkedHashMap<>();
        for (RuleRow rule : rules) {
            String ruleAnt = rule.antecedentKey().toLowerCase(Locale.ROOT);
            String ruleAntCanon = canonical(rule.antecedentKey().split(" \\+ ")[0]);
            boolean matches = antecedentKeys.contains(ruleAnt) || antecedentKeys.contains(ruleAntCanon);
            if (!matches) {
                continue;
            }
            MenuRow target = rule.consequentItemId() != null ? byId.get(rule.consequentItemId()) : null;
            if (target == null) {
                target = byCanonicalTitle.get(canonical(rule.consequentTitle()));
            }
            if (target == null || cartItemIds.contains(target.id())
                    || cartCategoryIds.contains(target.categoryId())
                    || (cartHasDrink && isDrinkCategory(target.categoryTitle()))
                    || suggestions.containsKey(target.id())) {
                continue;
            }
            int pct = (int) Math.round(rule.confidence() * 100);
            String reason = pct + "% (" + rule.timeWindow().replace('_', ' ') + ", lift "
                    + String.format(Locale.ROOT, "%.2f", rule.lift()) + "x)";
            suggestions.put(target.id(), new UpsellSuggestion(
                    rule.id(),
                    rule.antecedentLabel(),
                    target.id(),
                    target.title(),
                    Money.format(target.basePrice()),
                    rule.confidence(),
                    rule.lift(),
                    reason));
            if (suggestions.size() >= 3) {
                break;
            }
        }
        return List.copyOf(suggestions.values());
    }

    private static boolean isDrinkCategory(String categoryTitle) {
        if (categoryTitle == null) {
            return false;
        }
        String low = categoryTitle.trim().toLowerCase(Locale.ROOT);
        return low.contains("кофе") || low.contains("чай") || low.contains("coffee") || low.contains("tea");
    }

    private static String canonical(String title) {
        String low = title.trim().toLowerCase(Locale.ROOT);
        return ALIAS_TO_CANONICAL.getOrDefault(low, low);
    }

    private static String windowForHour(int hour) {
        if (hour >= 8 && hour < 11) {
            return "MORNING_08_10";
        }
        if (hour >= 11 && hour < 14) {
            return "MIDDAY_10_14";
        }
        if (hour >= 14 && hour < 19) {
            return "AFTERNOON_14_18";
        }
        return "ALL_DAY";
    }
}
