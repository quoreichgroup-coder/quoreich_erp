package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** MVP-07: revisioned templates add only missing employee assignments and preserve exceptions. */
@SpringBootTest
class PayrollTemplatesIT {
  private static final String DB="qerp_it_payroll_templates";
  private static final String T=PostgresFixture.ALPHA_TENANT, U=PostgresFixture.ALPHA_USER;
  private static final ObjectMapper JSON=new ObjectMapper();
  private String employee, component, template;

  @DynamicPropertySource static void properties(DynamicPropertyRegistry registry){PostgresFixture.configureContext(DB,registry);}

  @BeforeEach void setup() throws Exception {
    PostgresFixture.loadReferenceDatasetOnce(DB); PostgresFixture.applySyscohada(DB,T); PostgresFixture.grantRoles(DB,U,"admin",T); PostgresFixture.completeCompanyFixture(DB,T);
    owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('"+T+"','contract_type','cdi','CDI') ON CONFLICT DO NOTHING;");
    employee=UUID.randomUUID().toString(); component=UUID.randomUUID().toString();
    owner("INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,base_salary,currency,status) VALUES ('"+employee+"','"+T+"','TPL-"+employee.substring(0,8)+"','Awa','Test','CDI','2030-01-01',100000,'XOF','active');"
      +"INSERT INTO hr_payroll_components(id,tenant_id,code,label,kind,calculation_method,amount,effective_from,active) VALUES ('"+component+"','"+T+"','TPL-"+component.substring(0,8)+"','Prime modèle','earning','fixed',5000,'2030-01-01',true)");
    JsonNode saved=JSON.readTree(user("SELECT public.save_hr_payroll_template(jsonb_build_object('code','T-"+templateCode()+"','label','Mensuel','effective_from','2038-01-01','lines',jsonb_build_array(jsonb_build_object('component_id','"+component+"','amount_override',null,'quantity',null))))::text")); template=saved.path("id").asString();
  }

  @Test void previewIsReadOnlyAndApplyAddsMissingAssignmentIdempotently() throws Exception {
    JsonNode preview=preview(); assertThat(preview.path("created").asInt()).isEqualTo(1); assertThat(count()).isEqualTo("0");
    JsonNode applied=apply(preview.path("preview_hash").asString()); assertThat(applied.path("created").asInt()).isEqualTo(1); assertThat(count()).isEqualTo("1");
    assertThat(ownerText("SELECT source_template_line_id IS NOT NULL FROM hr_employee_payroll_components WHERE employee_id='"+employee+"'")).isEqualTo("t");
    JsonNode again=preview(); assertThat(again.path("preserved").asInt()).isEqualTo(1); assertThat(apply(again.path("preview_hash").asString()).path("created").asInt()).isZero(); assertThat(count()).isEqualTo("1");
  }

  @Test void inactiveOverrideAndQuantityArePreservedWithoutReactivationOrDateChange() throws Exception {
    owner("INSERT INTO hr_employee_payroll_components(tenant_id,employee_id,component_id,amount_override,quantity,effective_from,effective_to,active,created_by) VALUES ('"+T+"','"+employee+"','"+component+"',7200,12,'2038-01-01','2038-12-31',false,'"+U+"')");
    JsonNode preview=preview(); assertThat(preview.path("preserved").asInt()).isEqualTo(1);
    JsonNode row=preview.path("rows").get(0).path("existing").get(0); assertThat(row.path("amount_override").decimalValue()).isEqualByComparingTo("7200"); assertThat(row.path("quantity").decimalValue()).isEqualByComparingTo("12");
    apply(preview.path("preview_hash").asString());
    assertThat(ownerText("SELECT amount_override::text||'|'||quantity::text||'|'||active::text||'|'||effective_to::text FROM hr_employee_payroll_components WHERE employee_id='"+employee+"'")).isEqualTo("7200.0000|12.0000|false|2038-12-31");
  }

  @Test void changedAssignmentsInvalidatePreviewBeforeAnyWrite() throws Exception {
    JsonNode preview=preview(); owner("INSERT INTO hr_employee_payroll_components(tenant_id,employee_id,component_id,amount_override,effective_from,active,created_by) VALUES ('"+T+"','"+employee+"','"+component+"',999,'2038-02-01',false,'"+U+"')");
    assertThatThrownBy(()->apply(preview.path("preview_hash").asString())).hasMessageContaining("Simulation modifiée");
    assertThat(count()).isEqualTo("1");
  }

  private JsonNode preview() throws Exception { return JSON.readTree(user("SELECT public.prepare_hr_payroll_template('"+template+"',jsonb_build_object('revision',1,'employee_ids',jsonb_build_array('"+employee+"'),'effective_from','2038-05-01'),false)::text")); }
  private JsonNode apply(String hash) throws Exception { return JSON.readTree(user("SELECT public.prepare_hr_payroll_template('"+template+"',jsonb_build_object('revision',1,'employee_ids',jsonb_build_array('"+employee+"'),'effective_from','2038-05-01','preview_hash','"+hash+"'),true)::text")); }
  private String count(){return ownerText("SELECT count(*)::text FROM hr_employee_payroll_components WHERE employee_id='"+employee+"'");}
  private static String templateCode(){return UUID.randomUUID().toString().substring(0,8);}
  private static void owner(String sql){PostgresFixture.execute(PostgresFixture.urlOf(DB),sql);}
  private static String ownerText(String sql){try(Connection c=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.ADMIN_USER,PostgresFixture.ADMIN_PASSWORD);Statement s=c.createStatement();var rs=s.executeQuery(sql)){return rs.next()?rs.getString(1):null;}catch(SQLException e){throw new IllegalStateException(e);}}
  private static String user(String sql)throws SQLException{try(Connection c=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.API_USER,PostgresFixture.API_PASSWORD)){c.setAutoCommit(false);try(var p=c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")){p.setString(1,"{\"sub\":\""+U+"\",\"role\":\"authenticated\"}");p.execute();}try(Statement s=c.createStatement();var rs=s.executeQuery(sql)){String value=rs.next()?rs.getString(1):null;c.commit();return value;}catch(SQLException e){c.rollback();throw e;}}}
}
