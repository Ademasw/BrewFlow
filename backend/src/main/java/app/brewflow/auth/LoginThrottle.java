package app.brewflow.auth;

import app.brewflow.common.BrewFlowProperties;
import java.time.Clock;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * Per-address and per-device throttle on failed logins (section 8). Per-account lockout lives in
 * staff_user.failed_attempts. All cafe tablets usually share one address, so the address limit is the cafe-wide one
 * and the lower device limit stops one tablet without locking out the others.
 */
@Component
public class LoginThrottle {

    private final Map<String, Deque<Long>> failures = new ConcurrentHashMap<>();
    private final int ipMaxFailures;
    private final int deviceMaxFailures;
    private final long windowMillis;
    private final Clock clock;

    public LoginThrottle(BrewFlowProperties props, Clock clock) {
        this.ipMaxFailures = props.login().ipMaxFailures();
        this.deviceMaxFailures = props.login().deviceMaxFailures();
        this.windowMillis = props.login().ipWindow().toMillis();
        this.clock = clock;
    }

    public boolean isBlocked(String address, String device) {
        return reached("ip:" + address, ipMaxFailures) || (device != null && reached("device:" + device, deviceMaxFailures));
    }

    public void recordFailure(String address, String device) {
        add("ip:" + address);
        if (device != null) {
            add("device:" + device);
        }
    }

    public void reset() {
        failures.clear();
    }

    private boolean reached(String key, int max) {
        Deque<Long> times = failures.get(key);
        if (times == null) {
            return false;
        }
        synchronized (times) {
            prune(times);
            return times.size() >= max;
        }
    }

    private void add(String key) {
        Deque<Long> times = failures.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (times) {
            prune(times);
            times.addLast(clock.millis());
        }
    }

    private void prune(Deque<Long> times) {
        long cutoff = clock.millis() - windowMillis;
        while (!times.isEmpty() && times.peekFirst() < cutoff) {
            times.removeFirst();
        }
    }
}
