package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;


/** Documentary contracts do not modify employment state or payroll. */
@SpringBootTest
class HrContractsIT {
  private static final String DB="qerp_it_hr_contracts";
  private static final String T=PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN=PostgresFixture.ALPHA_USER;
  private String employee;
  @DynamicPropertySource static void properties(DynamicPropertyRegistry r){PostgresFixture.configureContext(DB,r);}
  @BeforeEach void setup() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.completeCompanyFixture(DB,T);
    PostgresFixture.grantRoles(DB,ADMIN,"admin",T);
    owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('"+T+"','contract_type','cdi','CDI') ON CONFLICT (tenant_id,kind,code) DO NOTHING");
    employee=java.util.UUID.randomUUID().toString();
    owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status) VALUES ('"+employee+"','"+T+"','CTR-"+employee+"','Awa','Test','cdi','2020-01-01',200000,'XOF','active')");
  }
  String save(String extra) throws SQLException {
    return user("SELECT record_hr_employee_contract('{\"employee_id\":\""+employee+"\",\"starts_on\":\"2040-01-01\",\"ends_on\":\"2040-12-31\""+extra+"}'::jsonb)::text");
  }
  @Test void inheritsApprovedTypeAndKeepsEmploymentUntouched() throws Exception {
    String id=save(",\"contract_type\":\"untrusted\"");
    assertThat(ownerText("SELECT contract_type||'|'||(contract_number IS NOT NULL)::text FROM hr_employee_contracts WHERE id='"+id+"'")).isEqualTo("cdi|true");
    assertThat(ownerText("SELECT (end_date IS NULL)::text||'|'||status FROM employees WHERE id='"+employee+"'")).isEqualTo("true|active");
    assertThatThrownBy(()->user("UPDATE hr_employee_contracts SET ends_on='2041-01-01' WHERE id='"+id+"'")).isInstanceOf(SQLException.class);
  }
  @Test void correctionAppendsAndReminderUsesCompanySetting() throws Exception {
    String first=save("");
    String next=save(",\"revises_id\":\""+first+"\",\"reason\":\"Correction justifiee\"");
    assertThat(ownerText("SELECT count(*) FROM hr_employee_contracts WHERE employee_id='"+employee+"'")).isEqualTo("2");
    user("SELECT set_hr_contract_reminder_days(10)");
    assertThat(user("SELECT list_hr_employee_contracts('"+employee+"','2040-12-25')->0->>'deadline_status'")).isEqualTo("due");
    assertThat(user("SELECT list_hr_employee_contracts('"+employee+"','2041-01-01')->0->>'deadline_status'")).isEqualTo("expired");
    assertThatThrownBy(()->save(",\"revises_id\":\""+first+"\",\"reason\":\"Second branch\"")).hasMessageContaining("revision");
  }
  @Test void rejectsForeignEmployeeAndInvalidDates() throws Exception {
    assertThatThrownBy(()->user("SELECT record_hr_employee_contract('{\"employee_id\":\"00000000-0000-0000-0000-000000000001\",\"starts_on\":\"2040-01-01\"}')")).isInstanceOf(SQLException.class);
    assertThatThrownBy(()->user("SELECT record_hr_employee_contract('{\"employee_id\":\""+employee+"\",\"starts_on\":\"2040-02-01\",\"ends_on\":\"2040-01-01\"}')")).hasMessageContaining("Dates");
    assertThatThrownBy(()->user("SELECT set_hr_contract_reminder_days(-1)")).isInstanceOf(SQLException.class);
  }

  @Test void linkedEvidenceCannotBeDeletedAndReaderCannotWrite() throws Exception {
    String doc=java.util.UUID.randomUUID().toString();
    owner("INSERT INTO document_attachments(id,tenant_id,doc_type,doc_id,file_name,mime_type,size_bytes,storage_path,uploaded_by) VALUES ('"+doc+"','"+T+"','employee','"+employee+"','contrat.pdf','application/pdf',10,'test-contract/"+doc+"','"+ADMIN+"')");
    save(",\"attachment_id\":\""+doc+"\"");
    assertThatThrownBy(()->owner("UPDATE document_attachments SET deleted_at=now(),delete_reason='test' WHERE id='"+doc+"'")).hasMessageContaining("Justificatif utilise");
    String reader=java.util.UUID.randomUUID().toString();
    owner("INSERT INTO auth.users(id) VALUES ('"+reader+"'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"+reader+"','"+T+"','Auditeur')");
    PostgresFixture.grantRoles(DB,reader,"hr_auditor",T);
    assertThatThrownBy(()->userAs(reader,"SELECT record_hr_employee_contract('{\"employee_id\":\""+employee+"\",\"starts_on\":\"2041-01-01\"}')")).isInstanceOf(SQLException.class);
    assertThat(userAs(reader,"SELECT jsonb_array_length(list_hr_employee_contracts('"+employee+"'))::text")).isEqualTo("1");
  }

  @Test void isolatesActualForeignContractsThroughRpcAndRls() throws Exception {
    String beta=PostgresFixture.BETA_TENANT, actor=PostgresFixture.BETA_USER;
    PostgresFixture.completeCompanyFixture(DB,beta);
    PostgresFixture.grantRoles(DB,actor,"admin",beta);
    String other=java.util.UUID.randomUUID().toString();
    owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('"+beta+"','contract_type','cdi','CDI') ON CONFLICT (tenant_id,kind,code) DO NOTHING;"
      +"INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status) VALUES ('"+other+"','"+beta+"','B-"+other+"','Autre','Societe','cdi','2020-01-01',100000,'XOF','active')");
    String foreign=userAs(actor,"SELECT record_hr_employee_contract('{\"employee_id\":\""+other+"\",\"starts_on\":\"2040-01-01\"}')::text");
    assertThat(user("SELECT jsonb_array_length(list_hr_employee_contracts('"+other+"'))::text")).isEqualTo("0");
    assertThat(user("SELECT count(*)::text FROM hr_employee_contracts WHERE id='"+foreign+"'")).isEqualTo("0");
    assertThatThrownBy(()->user("SELECT record_hr_employee_contract('{\"employee_id\":\""+other+"\",\"starts_on\":\"2041-01-01\"}')")).isInstanceOf(SQLException.class);
  }
  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), sql);
  }

  private static String ownerText(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER,
        PostgresFixture.ADMIN_PASSWORD); Statement s = c.createStatement(); var rs = s.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }

  private static String user(String sql) throws SQLException {
    return userAs(ADMIN,sql);
  }

  private static String userAs(String actor,String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER,
        PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (var p = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        p.setString(1, "{\"sub\":\"" + actor + "\",\"role\":\"authenticated\"}");
        p.execute();
      }
      try (Statement s = c.createStatement(); var rs = s.executeQuery(sql)) {
        String value = rs.next() ? rs.getString(1) : null;
        c.commit();
        return value;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }
}
