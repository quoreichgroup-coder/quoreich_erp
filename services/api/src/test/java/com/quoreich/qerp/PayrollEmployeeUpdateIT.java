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

/** MVP-11: mapped identity updates preserve missing fields; compensation is never imported as identity. */
@SpringBootTest
class PayrollEmployeeUpdateIT {
  private static final String DB="qerp_it_employee_updates";
  private static final String T=PostgresFixture.ALPHA_TENANT, U=PostgresFixture.ALPHA_USER;
  private String matricule;

  @DynamicPropertySource static void properties(DynamicPropertyRegistry registry){PostgresFixture.configureContext(DB,registry);}

  @BeforeEach void setup(){
    PostgresFixture.loadReferenceDatasetOnce(DB); PostgresFixture.grantRoles(DB,U,"admin",T); PostgresFixture.completeCompanyFixture(DB,T);
    owner("INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('"+T+"','contract_type','cdi','CDI') ON CONFLICT(tenant_id,kind,code) DO UPDATE SET active=true,label=EXCLUDED.label");
    matricule="UPD-"+UUID.randomUUID().toString().substring(0,8);
    owner("INSERT INTO employees(tenant_id,matricule,first_name,last_name,email,phone,contract_type,hire_date,base_salary,currency,status)"
      +" VALUES ('"+T+"','"+matricule+"','Awa','Traoré','awa@example.test','70000000','CDI','2032-01-01',250000,'XOF','active')");
  }

  @Test void previewDoesNotWriteAndConfirmedPartialUpdatePreservesAbsentFields() throws Exception {
    String rows=rows("first_name","Awa Mariam"); String preview=simulate(rows);
    assertThat(preview).as("simulation details").contains("\"status\": \"ok\"");
    assertThat(employee()).isEqualTo("Awa|Traoré|awa@example.test|70000000|250000.00");
    String run=scalar("SELECT '"+preview+"'::jsonb->>'run_id'");
    asUser("SELECT public.import_hr_employee_updates('"+rows+"'::jsonb,'"+run+"'::uuid)::text");
    assertThat(employee()).isEqualTo("Awa Mariam|Traoré|awa@example.test|70000000|250000.00");
  }

  @Test void changesSincePreviewRejectTheWholeUpdateBeforeWriting() throws Exception {
    String rows=rows("phone","71000000"); String preview=simulate(rows);
    assertThat(preview).as("simulation details").contains("\"status\": \"ok\"");
    String run=scalar("SELECT '"+preview+"'::jsonb->>'run_id'");
    owner("UPDATE employees SET email='changed@example.test' WHERE tenant_id='"+T+"' AND matricule='"+matricule+"'");
    assertThatThrownBy(()->asUser("SELECT public.import_hr_employee_updates('"+rows+"'::jsonb,'"+run+"'::uuid)::text"))
      .hasMessageContaining("simulation");
    assertThat(employee()).isEqualTo("Awa|Traoré|changed@example.test|70000000|250000.00");
  }

  @Test void salaryCannotEnterThroughIdentityImport() throws Exception {
    String rows="[{\"matricule\":\""+matricule+"\",\"fields\":{\"base_salary\":900000}}]";
    String result=simulate(rows);
    assertThat(result).contains("\"error_count\": 1");
    assertThat(employee()).endsWith("|250000.00");
  }

  private String rows(String field,String value){return "[{\"matricule\":\""+matricule+"\",\"fields\":{\""+field+"\":\""+value+"\"}}]";}
  private String simulate(String rows)throws SQLException{return asUser("SELECT public.simulate_hr_employee_updates('"+rows+"'::jsonb,'updates.csv')::text");}
  private String employee(){return scalar("SELECT first_name||'|'||last_name||'|'||COALESCE(email,'')||'|'||COALESCE(phone,'')||'|'||base_salary::text FROM employees WHERE tenant_id='"+T+"' AND matricule='"+matricule+"'");}
  private static String scalar(String sql){try(Connection c=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.ADMIN_USER,PostgresFixture.ADMIN_PASSWORD);Statement s=c.createStatement();var rs=s.executeQuery(sql)){return rs.next()?rs.getString(1):null;}catch(SQLException e){throw new IllegalStateException(e);}}
  private static String asUser(String sql)throws SQLException{try(Connection c=DriverManager.getConnection(PostgresFixture.urlOf(DB),PostgresFixture.API_USER,PostgresFixture.API_PASSWORD)){c.setAutoCommit(false);try(var p=c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")){p.setString(1,"{\"sub\":\""+U+"\",\"role\":\"authenticated\"}");p.execute();}try(Statement s=c.createStatement();var rs=s.executeQuery(sql)){String result=rs.next()?rs.getString(1):null;c.commit();return result;}catch(SQLException e){c.rollback();throw e;}}}
  private static void owner(String sql){PostgresFixture.execute(PostgresFixture.urlOf(DB),sql);}
}
