package com.quoreich.qerp;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
@SpringBootTest
@AutoConfigureMockMvc
class HrDateSerializationIT {
 static final String DB="qerp_it_hr_date_serialization";
 @DynamicPropertySource static void properties(DynamicPropertyRegistry r){PostgresFixture.configureContext(DB,r);}
 @Autowired MockMvc mvc;
 @Test void employeeSqlDatesRemainCalendarDatesWithoutTimezone() throws Exception {
  PostgresFixture.loadReferenceDatasetOnce(DB);
  String tenant=PostgresFixture.ALPHA_TENANT,user=PostgresFixture.ALPHA_USER,id=UUID.randomUUID().toString();
  PostgresFixture.completeCompanyFixture(DB,tenant);
  PostgresFixture.grantRoles(DB,user,"admin",tenant);
  PostgresFixture.execute(PostgresFixture.urlOf(DB),"INSERT INTO hr_movement_references(tenant_id,kind,code,label) VALUES ('"+tenant+"','contract_type','cdi','CDI') ON CONFLICT (tenant_id,kind,code) DO NOTHING;"
    +"INSERT INTO employees(id,tenant_id,matricule,first_name,last_name,contract_type,hire_date,end_date,base_salary,currency,status) VALUES ('"+id+"','"+tenant+"','DATE-"+id+"','Awa','Dates','cdi','2020-01-02','2090-03-04',100000,'XOF','active')");
  String body=mvc.perform(get("/api/v1/hr/employees").with(jwt().jwt(b->b.subject(user))))
    .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
  List<Map<String,Object>> rows=com.jayway.jsonpath.JsonPath.read(body,"$");
  Map<String,Object> employee=rows.stream().filter(e->id.equals(e.get("id"))).findFirst().orElseThrow();
  assertThat(employee.get("hire_date")).isEqualTo("2020-01-02");
  assertThat(employee.get("end_date")).isEqualTo("2090-03-04");
 }
}
