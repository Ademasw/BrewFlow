package app.brewflow.common;

import java.sql.SQLException;
import java.sql.SQLTransientConnectionException;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.transaction.TransactionSystemException;

import static org.assertj.core.api.Assertions.assertThat;

/** A lost database connection is a 503 whatever wraps it; a constraint violation is not. */
class DatabaseUnavailableTest {

    @Test
    void connectionFailuresAnywhereInTheChainCount() {
        TransactionSystemException commitOnDeadConnection = new TransactionSystemException("commit failed",
                new SQLException("terminating connection due to administrator command", "57P01"));
        assertThat(GlobalExceptionHandler.databaseUnavailable(commitOnDeadConnection)).isTrue();
        assertThat(GlobalExceptionHandler.databaseUnavailable(
                new RuntimeException(new SQLException("connection refused", "08001")))).isTrue();
        assertThat(GlobalExceptionHandler.databaseUnavailable(
                new IllegalStateException(new SQLTransientConnectionException("pool timeout")))).isTrue();
        // what the full suite produced: the rollback on a terminated pooled connection failed
        assertThat(GlobalExceptionHandler.databaseUnavailable(
                new TransactionSystemException("JDBC rollback failed", new SQLException("Connection is closed")))).isTrue();
    }

    @Test
    void dataErrorsStayErrors() {
        assertThat(GlobalExceptionHandler.databaseUnavailable(
                new DataIntegrityViolationException("x", new SQLException("duplicate key", "23505")))).isFalse();
        assertThat(GlobalExceptionHandler.databaseUnavailable(new IllegalStateException("bug"))).isFalse();
    }
}
