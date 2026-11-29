package app.brewflow;

import app.brewflow.support.ApiClient;
import app.brewflow.support.ApiClient.Resp;
import app.brewflow.support.ScratchDatabase;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;

/** BF-S1-06 and section 8: with PostgreSQL gone, readiness is DOWN and the API answers 503 in the error envelope. */
class OutageTest {

    @Test
    void databaseOutageIsReportedNotHidden() throws InterruptedException {
        try (ScratchDatabase db = new ScratchDatabase()) {
            SpringApplication app = new SpringApplication(BrewFlowApplication.class);
            try (var ctx = app.run("--brewflow.app-mode=TRAINING", "--server.port=0",
                    "--server.servlet.session.cookie.secure=false",
                    "--spring.datasource.url=" + db.url(),
                    "--spring.datasource.hikari.connection-timeout=1500",
                    "--logging.level.brewflow.access=WARN")) {
                int port = ctx.getEnvironment().getRequiredProperty("local.server.port", Integer.class);
                ApiClient client = new ApiClient(port, ctx.getBean(ObjectMapper.class));
                assertThat(client.get("/actuator/health/readiness").status()).isEqualTo(200);

                db.takeDown();
                Resp ready = client.get("/actuator/health/readiness");
                assertThat(ready.status()).isEqualTo(503);
                assertThat(ready.text("status")).isEqualTo("DOWN");
                // liveness stays UP: restarting the JVM does not bring the database back
                assertThat(client.get("/actuator/health/liveness").status()).isEqualTo(200);

                Resp login = client.login("nobody", "whatever-123456");
                assertThat(login.status()).isEqualTo(503);
                assertThat(login.code()).isEqualTo("TEMPORARILY_UNAVAILABLE");
                assertThat(login.raw()).doesNotContain("Exception").doesNotContain("jdbc:");

                db.bringBack();
                // the pool drops its broken connections on use and recovers without a restart
                long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
                int status = 0;
                while (status != 200 && System.nanoTime() < deadline) {
                    status = client.get("/actuator/health/readiness").status();
                    Thread.sleep(200);
                }
                assertThat(status).isEqualTo(200);
            }
        }
    }
}
