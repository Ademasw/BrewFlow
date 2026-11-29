package app.brewflow.support;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;

/**
 * A throwaway database on the same PostgreSQL 18 server as brewflow_test, for tests that migrate from empty or take
 * the database away. Dropped on close.
 */
public final class ScratchDatabase implements AutoCloseable {

    public static final String TEST_DB_URL = System.getenv().getOrDefault("BREWFLOW_TEST_DB_URL",
            "jdbc:postgresql://127.0.0.1:55432/brewflow_test");
    public static final String USER = System.getenv().getOrDefault("BREWFLOW_DB_USER", "postgres");
    public static final String PASSWORD = System.getenv().getOrDefault("BREWFLOW_DB_PASSWORD", "");

    private final String name = "bf_scratch_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);

    public ScratchDatabase() {
        admin("create database " + name);
    }

    public String url() {
        return serverUrl() + name;
    }

    /** Ends every connection and refuses new ones: a database outage as the application sees it. */
    public void takeDown() {
        admin("alter database " + name + " allow_connections false");
        admin("select pg_terminate_backend(pid) from pg_stat_activity where datname = '" + name + "'");
    }

    public void bringBack() {
        admin("alter database " + name + " allow_connections true");
    }

    @Override
    public void close() {
        admin("drop database if exists " + name + " with (force)");
    }

    private static String serverUrl() {
        return TEST_DB_URL.substring(0, TEST_DB_URL.lastIndexOf('/') + 1);
    }

    private static void admin(String sql) {
        try (Connection c = DriverManager.getConnection(serverUrl() + "postgres", USER, PASSWORD);
             Statement s = c.createStatement()) {
            s.execute(sql);
        } catch (SQLException e) {
            throw new IllegalStateException(sql, e);
        }
    }
}
