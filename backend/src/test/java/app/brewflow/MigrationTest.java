package app.brewflow;

import app.brewflow.support.ScratchDatabase;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.UUID;
import java.util.stream.Stream;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** BF-S1-02 on real PostgreSQL 18: clean migrate twice, foreign keys hold, an edited migration is refused, DB down. */
class MigrationTest {

    private static final Path MIGRATIONS = Path.of("src/main/resources/db/migration");

    private static Flyway flyway(String url, Path location) {
        return Flyway.configure()
                .dataSource(url, ScratchDatabase.USER, ScratchDatabase.PASSWORD)
                .locations("filesystem:" + location.toAbsolutePath())
                .connectRetries(0)
                .load();
    }

    @Test
    void cleanMigrateTwice() {
        try (ScratchDatabase db = new ScratchDatabase()) {
            Flyway flyway = flyway(db.url(), MIGRATIONS);
            assertThat(flyway.migrate().migrationsExecuted).isEqualTo(5);
            assertThat(flyway.migrate().migrationsExecuted).isZero();
            assertThat(flyway.validateWithResult().validationSuccessful).isTrue();
        }
    }

    @Test
    void foreignKeysRefuseOrphans() throws SQLException {
        try (ScratchDatabase db = new ScratchDatabase()) {
            flyway(db.url(), MIGRATIONS).migrate();
            try (Connection c = DriverManager.getConnection(db.url(), ScratchDatabase.USER, ScratchDatabase.PASSWORD);
                 PreparedStatement insert = c.prepareStatement(
                         "insert into menu_item (id, category_id, title, base_price) values (?, ?, 'Latte', 200.00)")) {
                insert.setObject(1, UUID.randomUUID());
                insert.setObject(2, UUID.randomUUID());
                assertThatThrownBy(insert::executeUpdate)
                        .isInstanceOfSatisfying(SQLException.class, e -> assertThat(e.getSQLState()).isEqualTo("23503"));
            }
        }
    }

    @Test
    void editedAppliedMigrationIsRefused(@TempDir Path copy) throws IOException {
        try (Stream<Path> files = Files.list(MIGRATIONS)) {
            for (Path f : files.toList()) {
                Files.copy(f, copy.resolve(f.getFileName()));
            }
        }
        try (ScratchDatabase db = new ScratchDatabase()) {
            flyway(db.url(), copy).migrate();
            Files.writeString(copy.resolve("V1__staff_and_menu.sql"), "\nselect 1;\n", StandardOpenOption.APPEND);
            Flyway edited = flyway(db.url(), copy);
            assertThat(edited.validateWithResult().validationSuccessful).isFalse();
            // the application migrates with validation on, so it refuses to start on a changed history
            assertThatThrownBy(edited::migrate).hasMessageContaining("checksum mismatch");
        }
    }

    @Test
    void databaseDownFailsInsteadOfHalfMigrating() {
        try (ScratchDatabase db = new ScratchDatabase()) {
            db.takeDown();
            assertThatThrownBy(() -> flyway(db.url(), MIGRATIONS).migrate())
                    .hasMessageContaining("Unable to obtain connection");
        }
    }
}
