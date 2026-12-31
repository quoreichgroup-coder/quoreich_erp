package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Each SQL scenario rolls back; never uses the development database. */
@SpringBootTest
@AutoConfigureMockMvc
class GlTransferIT {
  private static final String DB = "qerp_it_gl_transfer";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String USER = PostgresFixture.ALPHA_USER;
  @Autowired MockMvc mvc;
  @DynamicPropertySource static void properties(DynamicPropertyRegistry r) { PostgresFixture.configureContext(DB, r); }
  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, USER, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  private void scenario(String body) {
    scenario(body, "ROLLBACK");
  }
  private void scenario(String body, String end) {
    PostgresFixture.execute(PostgresFixture.urlOf(DB), "BEGIN; SELECT set_config('request.jwt.claim.sub','" + USER + "',true);"
        + "CREATE FUNCTION pg_temp.make_entry(_d date, _cost text DEFAULT NULL, _amount integer DEFAULT 100, _bank text DEFAULT '521') RETURNS uuid LANGUAGE plpgsql AS $f$ DECLARE e uuid; BEGIN "
        + "INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + A
        + "','TEST-'||gen_random_uuid(),_d,'treasury','draft','" + USER + "') RETURNING id INTO e;"
        + "INSERT INTO journal_lines(entry_id,account_id,debit,credit,cost_center) SELECT e,id,greatest(_amount,0),greatest(-_amount,0),_cost FROM gl_accounts WHERE tenant_id='" + A + "' AND code='601';"
        + "INSERT INTO journal_lines(entry_id,account_id,debit,credit,cost_center) SELECT e,id,greatest(-_amount,0),greatest(_amount,0),_cost FROM gl_accounts WHERE tenant_id='" + A + "' AND code=_bank;"
        + "UPDATE journal_entries SET status='posted' WHERE id=e; RETURN e; END $f$;"
        + "DO $test$ DECLARE e uuid; e2 uuid; r jsonb; n integer; BEGIN " + body + " END $test$; " + end + ";");
  }
  private static final String DEFER = "INSERT INTO gl_transfer_settings(tenant_id,module_code,timing) VALUES ('" + A
      + "','TREASURY','on_request') ON CONFLICT(tenant_id,module_code) DO UPDATE SET timing='on_request',consolidation='none';";

  @Test void immediateIsDefaultAndPendingNeverEntersBalance() {
    scenario("e:=pg_temp.make_entry('2040-01-01'); IF (SELECT status FROM journal_entries WHERE id=e)<>'posted' THEN RAISE EXCEPTION 'default'; END IF;"
        + DEFER + "e2:=pg_temp.make_entry('2040-01-02'); IF (SELECT status FROM journal_entries WHERE id=e2)<>'pending' THEN RAISE EXCEPTION 'pending'; END IF;"
        + "IF EXISTS(SELECT 1 FROM gl_ledger_detail WHERE entry_id=e2) THEN RAISE EXCEPTION 'pending in ledger'; END IF;"
        + "BEGIN UPDATE gl_transfer_settings SET timing='on_post' WHERE tenant_id='" + A + "' AND module_code='TREASURY'; RAISE EXCEPTION 'allowed pending settings'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;"
        + "r:=create_gl_batch('TREASURY','2040-01-31'); IF (r->>'posted')::int<>1 THEN RAISE EXCEPTION 'transfer count'; END IF;"
        + "r:=create_gl_batch('TREASURY','2040-01-31'); IF (r->>'posted')::int<>0 THEN RAISE EXCEPTION 'duplicate'; END IF;");
  }

  /** V630 (audit 76, P1) : la contre-passation d'un en-cours attend le transfert comme l'en-cours. */
  @Test void productionWipAndItsReversalWaitTogether() {
    scenario("INSERT INTO gl_transfer_settings(tenant_id,module_code,timing) VALUES ('" + A + "','PRODUCTION','on_request') ON CONFLICT(tenant_id,module_code) DO UPDATE SET timing='on_request';"
        + "FOR n IN 1..2 LOOP INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + A
        + "','WIP-'||gen_random_uuid(),date '2040-01-30'+n,CASE n WHEN 1 THEN 'production_wip' ELSE 'production_wip_reversal' END,'draft','" + USER + "') RETURNING id INTO e;"
        + "INSERT INTO journal_lines(entry_id,account_id,debit,credit) SELECT e,id,CASE code WHEN '601' THEN 50 ELSE 0 END,CASE code WHEN '601' THEN 0 ELSE 50 END FROM gl_accounts WHERE tenant_id='" + A + "' AND code IN ('601','521');"
        + "UPDATE journal_entries SET status='posted' WHERE id=e;"
        + "IF (SELECT status FROM journal_entries WHERE id=e)<>'pending' THEN RAISE EXCEPTION 'ecriture % transferee sans attendre',n; END IF; END LOOP;");
  }

  /** V635 (audit 76, P4) : en-cours de fin de mois face à son compte, écriture manuelle signalée. */
  @Test void productionWipReconcilesWithItsAccount() {
    String wip = "(SELECT subledger::int||'/'||ledger::int||'/'||status FROM gl_subledger_reconciliation(date '2040-01-31') WHERE area='WIP')";
    scenario("DECLARE w uuid; v uuid; k uuid; BEGIN "
        + "INSERT INTO gl_accounts(tenant_id,code,name,account_type) VALUES ('" + A + "','3419','En-cours atelier','asset'),('" + A + "','7349','Variation en-cours atelier','revenue');"
        + "SELECT id INTO w FROM gl_accounts WHERE tenant_id='" + A + "' AND code='3419'; SELECT id INTO v FROM gl_accounts WHERE tenant_id='" + A + "' AND code='7349';"
        + "INSERT INTO tenant_posting_accounts(tenant_id,role_code,gl_account_id) VALUES ('" + A + "','PRODUCTION_WIP',w) ON CONFLICT(tenant_id,role_code) DO UPDATE SET gl_account_id=w;"
        + "FOR n IN 1..3 LOOP INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + A
        + "','WIP-'||gen_random_uuid(),CASE n WHEN 2 THEN date '2040-02-01' ELSE date '2040-01-31' END,CASE n WHEN 1 THEN 'production_wip' WHEN 2 THEN 'production_wip_reversal' ELSE 'manual' END,'draft','" + USER + "') RETURNING id INTO k;"
        + "INSERT INTO journal_lines(entry_id,account_id,debit,credit) VALUES (k,w,CASE n WHEN 1 THEN 500 WHEN 3 THEN 20 ELSE 0 END,CASE n WHEN 2 THEN 500 ELSE 0 END),(k,v,CASE n WHEN 2 THEN 500 ELSE 0 END,CASE n WHEN 1 THEN 500 WHEN 3 THEN 20 ELSE 0 END);"
        + "IF n=1 THEN e:=k; ELSIF n=2 THEN e2:=k; END IF; IF n<3 THEN UPDATE journal_entries SET status='posted' WHERE id=k; END IF; END LOOP;"
        + "INSERT INTO production_wip_runs(tenant_id,wip_date,total,lines,entry_id,reversal_entry_id,created_by) VALUES ('" + A + "','2040-01-31',500,'[]',e,e2,'" + USER + "');"
        + "IF " + wip + " IS DISTINCT FROM '500/500/pass' THEN RAISE EXCEPTION 'concordance : %'," + wip + "; END IF;"
        + "UPDATE journal_entries SET status='posted' WHERE id=k;"
        + "IF " + wip + " IS DISTINCT FROM '500/520/warning' THEN RAISE EXCEPTION 'ecart : %'," + wip + "; END IF;"
        + "IF (SELECT subledger FROM production_ledger_reconciliation(date '2040-02-01'))<>0 THEN RAISE EXCEPTION 'reprise ignoree'; END IF; END;");
  }

  /** V490 (audit 66, E5) : un lot montre ses écritures en attente, sans les compter comme comptabilisées. */
  @Test void batchSummaryShowsPendingEntriesApart() {
    String lot = "(SELECT entry_count||'/'||total_debit::int||'/'||pending_count||'/'||pending_debit::int||'/'||(first_piece IS NULL) FROM journal_batch_summary WHERE tenant_id='" + A
        + "' AND batch_number='LOT-BQ-2041-01')";
    scenario(DEFER + "e:=pg_temp.make_entry('2041-01-05'); e2:=pg_temp.make_entry('2041-01-06',NULL,250);"
        + "IF " + lot + " IS DISTINCT FROM '0/0/2/350/true' THEN RAISE EXCEPTION 'avant transfert : %'," + lot + "; END IF;"
        + "PERFORM reverse_journal_entry(e2,'2041-01-07','Annulation');"
        + "IF " + lot + " IS DISTINCT FROM '0/0/1/100/true' THEN RAISE EXCEPTION 'après annulation : %'," + lot + "; END IF;"
        + "PERFORM create_gl_batch('TREASURY','2041-01-31');"
        + "IF " + lot + " IS DISTINCT FROM '1/100/0/0/false' THEN RAISE EXCEPTION 'après transfert : %'," + lot + "; END IF;");
  }

  @Test void pendingCannotBePromotedByDirectUpdateWithUnsetSessionFlag() {
    scenario(DEFER + "e:=pg_temp.make_entry('2040-02-01'); SET LOCAL ROLE authenticated;"
        + "BEGIN UPDATE journal_entries SET status='posted' WHERE id=e; RAISE EXCEPTION 'pending directly promoted'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;");
  }

  @Test void calendarCloseRefusesPendingEvenWhenAllSubledgersAreClosed() {
    scenario(DEFER + "e:=pg_temp.make_entry('2040-03-01');"
        + "INSERT INTO period_locks(tenant_id,period,module,status) SELECT '" + A + "','2040-03',code,'closed' FROM fiscal_modules WHERE NOT is_ledger ON CONFLICT DO NOTHING;"
        + "BEGIN PERFORM fiscal_period_set('" + A + "','2040-03','GL',true); RAISE EXCEPTION 'calendar accepted pending'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;");
  }

  @Test void cancellationDoesNotPostAndCannotBeTransferredAgain() {
    scenario(DEFER + "e:=pg_temp.make_entry('2040-04-01'); PERFORM reverse_journal_entry(e,'2040-04-02','Annulation');"
        + "IF (SELECT status FROM journal_entries WHERE id=e)<>'cancelled' THEN RAISE EXCEPTION 'cancellation'; END IF;"
        + "r:=create_gl_batch('TREASURY','2040-04-30'); IF (r->>'posted')::int<>0 THEN RAISE EXCEPTION 'cancelled posted'; END IF;");
  }

  @Test void groupingRetainsLegacyAnalyticDimensionsAndLinks() {
    scenario(DEFER + "UPDATE gl_transfer_settings SET consolidation='account_period' WHERE tenant_id='" + A + "' AND module_code='TREASURY';"
        + "e:=pg_temp.make_entry('2040-05-01','Centre A'); e2:=pg_temp.make_entry('2040-05-02','Centre B');"
        + "r:=create_gl_batch('TREASURY','2040-05-31'); IF (r->>'grouped')::int<>2 THEN RAISE EXCEPTION 'grouping'; END IF;"
        + "IF (SELECT count(DISTINCT l.cost_center) FROM journal_lines l JOIN gl_transfer_links x ON x.consolidated_entry_id=l.entry_id WHERE x.source_entry_id=e)<>2 THEN RAISE EXCEPTION 'analytic dimensions lost'; END IF;"
        + "IF (SELECT count(*) FROM gl_transfer_links WHERE source_entry_id IN(e,e2))<>2 THEN RAISE EXCEPTION 'missing source links'; END IF;"
        + "IF jsonb_array_length(gl_transfer_origins((SELECT consolidated_entry_id FROM gl_transfer_links WHERE source_entry_id=e)))<>2 THEN RAISE EXCEPTION 'unreadable source detail'; END IF;"
        + "PERFORM set_config('request.jwt.claim.sub','" + PostgresFixture.BETA_USER + "',true);"
        + "IF jsonb_array_length(gl_transfer_origins((SELECT consolidated_entry_id FROM gl_transfer_links WHERE source_entry_id=e)))<>0 THEN RAISE EXCEPTION 'source detail tenant leak'; END IF;");
  }

  @Test void openItemEntriesRemainDetailed() {
    scenario(DEFER + "UPDATE gl_transfer_settings SET consolidation='account_period' WHERE tenant_id='" + A + "' AND module_code='TREASURY';"
        + "UPDATE gl_accounts SET reconcilable=true WHERE tenant_id='" + A + "' AND code='521'; e:=pg_temp.make_entry('2040-06-01');"
        + "r:=create_gl_batch('TREASURY','2040-06-30'); IF (r->>'posted')::int<>1 OR (r->>'grouped')::int<>0 THEN RAISE EXCEPTION 'open items grouped'; END IF;");
  }

  @Test void apiReturnsEffectiveSettingsAndPreview() throws Exception {
    mvc.perform(get("/api/v1/gl/transfers/TREASURY/settings").with(jwt().jwt(b -> b.subject(USER))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.timing").value("on_post"))
        .andExpect(jsonPath("$.consolidation").value("none"));
    mvc.perform(get("/api/v1/gl/transfers/TREASURY/preview?to=2040-12-31").with(jwt().jwt(b -> b.subject(USER))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.rows").isArray()).andExpect(jsonPath("$.token").isNotEmpty());
  }

  @Test void changedSimulationIsRejectedAndFreshOneTransfersOnce() {
    scenario(DEFER + "e:=pg_temp.make_entry('2040-07-01'); r:=gl_transfer_snapshot('TREASURY','2040-07-31');"
        + "e2:=pg_temp.make_entry('2040-07-02'); BEGIN PERFORM transfer_gl_snapshot('TREASURY','2040-07-31',r->>'token'); RAISE EXCEPTION 'stale simulation accepted'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;"
        + "r:=gl_transfer_snapshot('TREASURY','2040-07-31'); IF (r->>'entry_count')::int<>2 THEN RAISE EXCEPTION 'incomplete preview'; END IF;"
        + "r:=transfer_gl_snapshot('TREASURY','2040-07-31',r->>'token'); IF (r->>'posted')::int<>2 THEN RAISE EXCEPTION 'fresh simulation rejected'; END IF;");
  }

  @Test void previewRetainsDimensionsAndNewBatchesAreDistinct() {
    scenario(DEFER + "UPDATE gl_transfer_settings SET batch_mode='new',consolidation='account_period' WHERE tenant_id='" + A + "' AND module_code='TREASURY';"
        + "e:=pg_temp.make_entry('2040-08-01','Centre A'); e2:=pg_temp.make_entry('2040-08-02','Centre B');"
        + "r:=gl_transfer_snapshot('TREASURY','2040-08-31'); IF jsonb_array_length(r->'rows')<>4 THEN RAISE EXCEPTION 'preview lost dimensions'; END IF;"
        + "PERFORM create_gl_batch('TREASURY','2040-08-31'); e:=pg_temp.make_entry('2040-08-03'); PERFORM create_gl_batch('TREASURY','2040-08-31');"
        + "IF (SELECT count(*) FROM journal_batches WHERE tenant_id='" + A + "' AND period='2040-08' AND seq>1)<>2 THEN RAISE EXCEPTION 'new batches'; END IF;");
  }

  @Test void closeRefusalLeavesPendingEntriesUnchanged() {
    scenario(DEFER + "e:=pg_temp.make_entry('2040-09-01');"
        + "BEGIN INSERT INTO period_locks(tenant_id,period,module,status) VALUES ('" + A + "','2040-09','GL','closed'); RAISE EXCEPTION 'closed pending'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;"
        + "IF (SELECT status FROM journal_entries WHERE id=e)<>'pending' THEN RAISE EXCEPTION 'changed on failed close'; END IF;");
  }

  @Test void inactiveSourceModuleCannotBeTransferredViaLegacyRpc() {
    scenario(DEFER + "e:=pg_temp.make_entry('2040-10-01'); UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + A + "' AND module_name='Treasury';"
        + "BEGIN PERFORM create_gl_batch('TREASURY','2040-10-31'); RAISE EXCEPTION 'inactive module transferred'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;");
  }

  @Test void cancelledPendingEntryCannotBeResurrected() {
    scenario(DEFER + "e:=pg_temp.make_entry('2040-11-01'); PERFORM reverse_journal_entry(e); SET LOCAL ROLE authenticated;"
        + "BEGIN UPDATE journal_entries SET status='posted' WHERE id=e; RAISE EXCEPTION 'cancelled resurrected'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;");
  }

  @Test void changingOpenItemPolicyInvalidatesSimulation() {
    scenario(DEFER + "UPDATE gl_transfer_settings SET consolidation='account_period' WHERE tenant_id='" + A + "' AND module_code='TREASURY';"
        + "e:=pg_temp.make_entry('2040-12-01'); r:=gl_transfer_snapshot('TREASURY','2040-12-31');"
        + "UPDATE gl_accounts SET reconcilable=true WHERE tenant_id='" + A + "' AND code='521';"
        + "BEGIN PERFORM transfer_gl_snapshot('TREASURY','2040-12-31',r->>'token'); RAISE EXCEPTION 'changed grouping policy accepted'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;");
  }

  @Test void neutralizedGroupFallsBackToDetailAndPreviewAgrees() {
    scenario(DEFER + "UPDATE gl_transfer_settings SET consolidation='account_period' WHERE tenant_id='" + A + "' AND module_code='TREASURY';"
        + "e:=pg_temp.make_entry('2041-01-01'); e2:=pg_temp.make_entry('2041-01-02',NULL,-100); r:=gl_transfer_snapshot('TREASURY','2041-01-31');"
        + "IF jsonb_array_length(r->'rows')<>4 THEN RAISE EXCEPTION 'empty preview for neutralized group'; END IF;"
        + "r:=transfer_gl_snapshot('TREASURY','2041-01-31',r->>'token'); IF (r->>'posted')::int<>2 THEN RAISE EXCEPTION 'neutralized group not detailed'; END IF;");
  }

  @Test void mixedDetailedAndGroupedEntriesReceiveChronologicalNumbers() {
    scenario(DEFER + "UPDATE gl_transfer_settings SET consolidation='account_period' WHERE tenant_id='" + A + "' AND module_code='TREASURY';"
        + "UPDATE gl_accounts SET reconcilable=true WHERE tenant_id='" + A + "' AND code='571';"
        + "e:=pg_temp.make_entry('2041-02-01'); e2:=pg_temp.make_entry('2041-02-20',NULL,100,'571'); PERFORM create_gl_batch('TREASURY','2041-02-28');"
        + "IF (SELECT c.piece_number>=d.piece_number FROM gl_transfer_links x JOIN journal_entries c ON c.id=x.consolidated_entry_id JOIN journal_entries d ON d.id=e2 WHERE x.source_entry_id=e) THEN RAISE EXCEPTION 'nonchronological numbering'; END IF;");
  }

  @Test void pendingLinesCannotBeMovedToADraftOrExtended() {
    scenario(DEFER + "e:=pg_temp.make_entry('2041-03-01'); INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + A
        + "','DRAFT-'||gen_random_uuid(),'2041-03-01','manual','draft','" + USER + "') RETURNING id INTO e2; SET LOCAL ROLE authenticated;"
        + "BEGIN UPDATE journal_lines SET entry_id=e2 WHERE entry_id=e; RAISE EXCEPTION 'pending lines moved'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;"
        + "BEGIN INSERT INTO journal_lines(entry_id,account_id,debit,credit) SELECT e,id,10,0 FROM gl_accounts WHERE tenant_id='" + A + "' AND code='601'; RAISE EXCEPTION 'pending lines extended'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;");
  }

  @Test void consolidatedHeaderCannotBeReversedInAdditionToItsSources() {
    scenario(DEFER + "UPDATE gl_transfer_settings SET consolidation='account_period' WHERE tenant_id='" + A + "' AND module_code='TREASURY';"
        + "e:=pg_temp.make_entry('2041-04-01'); e2:=pg_temp.make_entry('2041-04-02'); PERFORM create_gl_batch('TREASURY','2041-04-30');"
        + "PERFORM reverse_journal_entry(e,'2041-04-03');"
        + "BEGIN PERFORM reverse_journal_entry((SELECT consolidated_entry_id FROM gl_transfer_links WHERE source_entry_id=e),'2041-04-04'); RAISE EXCEPTION 'group double reversal allowed'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;");
  }

  @Test void apiRejectsAnonymousAndUserWithoutAccountingAccess() throws Exception {
    mvc.perform(get("/api/v1/gl/transfers/AP/settings")).andExpect(status().isUnauthorized());
    mvc.perform(get("/api/v1/gl/transfers/AP/settings").with(jwt().jwt(b -> b.subject(PostgresFixture.BETA_USER))))
        .andExpect(status().isForbidden());
  }

  @Test void apiCanSaveSimulateConfirmAndRejectDuplicateConfirmation() throws Exception {
    String path="/api/v1/gl/transfers/INVENTORY";
    mvc.perform(put(path+"/settings").with(jwt().jwt(b->b.subject(USER))).contentType("application/json")
        .content("{\"timing\":\"on_request\",\"batch_mode\":\"new\",\"consolidation\":\"none\"}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.timing").value("on_request"));
    PostgresFixture.execute(PostgresFixture.urlOf(DB),"BEGIN; SELECT set_config('request.jwt.claim.sub','"+USER+"',true); DO $$ DECLARE e uuid; BEGIN "
        +"INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('"+A+"','API-TRANSFER-'||gen_random_uuid(),'2042-01-01','stock_movement','draft','"+USER+"') RETURNING id INTO e;"
        +"INSERT INTO journal_lines(entry_id,account_id,debit,credit) SELECT e,id,25,0 FROM gl_accounts WHERE tenant_id='"+A+"' AND code='601';"
        +"INSERT INTO journal_lines(entry_id,account_id,debit,credit) SELECT e,id,0,25 FROM gl_accounts WHERE tenant_id='"+A+"' AND code='521';"
        +"UPDATE journal_entries SET status='posted' WHERE id=e; END $$; COMMIT;");
    var response=mvc.perform(get(path+"/preview?to=2042-01-31").with(jwt().jwt(b->b.subject(USER))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.entry_count").value(1)).andReturn().getResponse();
    String token=new tools.jackson.databind.ObjectMapper().readTree(response.getContentAsString()).get("token").asText();
    String body="{\"to\":\"2042-01-31\",\"token\":\""+token+"\"}";
    mvc.perform(post(path+"/post").with(jwt().jwt(b->b.subject(USER))).contentType("application/json").content(body))
        .andExpect(status().isOk()).andExpect(jsonPath("$.posted").value(1));
    mvc.perform(post(path+"/post").with(jwt().jwt(b->b.subject(USER))).contentType("application/json").content(body))
        .andExpect(status().is4xxClientError());
    mvc.perform(put(path+"/settings").with(jwt().jwt(b->b.subject(USER))).contentType("application/json")
        .content("{\"timing\":\"on_post\",\"batch_mode\":\"append\",\"consolidation\":\"none\"}"))
        .andExpect(status().isOk());
  }

  // ─── V494 : transfert d'un lot ou d'écritures choisies ───

  /** Écriture d'un autre module (encaissement client), au même journal de banque que la trésorerie. */
  private static final String RECEIPT = "INSERT INTO gl_transfer_settings(tenant_id,module_code,timing) VALUES ('" + A
      + "','AR','on_request') ON CONFLICT(tenant_id,module_code) DO UPDATE SET timing='on_request';"
      + "INSERT INTO journal_entries(tenant_id,entry_number,entry_date,source,status,created_by) VALUES ('" + A
      + "','REC-'||gen_random_uuid(),'2043-01-03','ar_receipt','draft','" + USER + "') RETURNING id INTO e2;"
      + "INSERT INTO journal_lines(entry_id,account_id,debit,credit) SELECT e2,id,40,0 FROM gl_accounts WHERE tenant_id='" + A + "' AND code='521';"
      + "INSERT INTO journal_lines(entry_id,account_id,debit,credit) SELECT e2,id,0,40 FROM gl_accounts WHERE tenant_id='" + A + "' AND code='411';"
      + "UPDATE journal_entries SET status='posted' WHERE id=e2;";
  private static String statusIs(String id, String expected) {
    return "IF (SELECT status FROM journal_entries WHERE id=" + id + ") IS DISTINCT FROM '" + expected + "' THEN RAISE EXCEPTION '" + id
        + " : % au lieu de " + expected + "',(SELECT status FROM journal_entries WHERE id=" + id + "); END IF;";
  }

  /** Le chemin de l'écran : une sélection porte soit des écritures, soit des lots ; l'autre liste arrive vide (null). */
  @Test void selectionIsPreviewedAndTransferredThroughTheApi() throws Exception {
    scenario(DEFER + "e:=pg_temp.make_entry('2044-01-05'); e2:=pg_temp.make_entry('2044-02-05');", "COMMIT");
    try {
      String entry = pending("2044-01-05", "id"), batch = pending("2044-02-05", "batch_id");
      for (String choice : new String[] {"\"entries\":[\"" + entry + "\"],\"batches\":null", "\"entries\":null,\"batches\":[\"" + batch + "\"]"}) {
        String preview = selection("preview", "{" + choice + "}");
        assertThat(preview).contains("\"entry_count\":1");
        String token = preview.replaceAll(".*\"token\":\"([^\"]+)\".*", "$1");
        assertThat(selection("post", "{\"token\":\"" + token + "\"," + choice + "}")).contains("\"posted\":1");
      }
      assertThat(PostgresFixture.countAsAdmin(DB, "SELECT count(*) FROM journal_entries WHERE status='pending'")).isZero();
    } finally {
      PostgresFixture.execute(PostgresFixture.urlOf(DB), "DELETE FROM gl_transfer_settings WHERE tenant_id='" + A + "' AND module_code='TREASURY'");
    }
  }
  private static String pending(String date, String column) {
    return PostgresFixture.textAsAdmin(DB, "SELECT " + column + "::text FROM journal_entries WHERE status='pending' AND entry_date='" + date + "'");
  }
  private String selection(String step, String body) throws Exception {
    return mvc.perform(post("/api/v1/gl/transfers/selection/" + step).with(jwt().jwt(b -> b.subject(USER)))
        .contentType(org.springframework.http.MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
  }

  @Test void chosenEntryIsTransferredAloneAndOlderOnesAreAnnounced() {
    scenario(DEFER + "e:=pg_temp.make_entry('2043-01-05'); e2:=pg_temp.make_entry('2043-01-20');"
        + "r:=gl_transfer_selection_snapshot(ARRAY[e2]);"
        + "IF (r->>'entry_count')::int<>1 OR jsonb_array_length(r->'rows')<>2 THEN RAISE EXCEPTION 'aperçu %',r; END IF;"
        + "IF r->'older'->>'count'<>'1' OR r->'older'->>'oldest'<>'2043-01-05' THEN RAISE EXCEPTION 'plus anciennes %',r->'older'; END IF;"
        + "r:=transfer_gl_selection(r->>'token',ARRAY[e2]); IF (r->>'posted')::int<>1 THEN RAISE EXCEPTION 'transfert %',r; END IF;"
        + statusIs("e2", "posted") + statusIs("e", "pending")
        // La plus ancienne passe ensuite : numéro suivant, sans trou ni doublon.
        + "r:=gl_transfer_selection_snapshot(ARRAY[e]); IF r->'older'->>'count'<>'0' THEN RAISE EXCEPTION 'reste %',r->'older'; END IF;"
        + "PERFORM transfer_gl_selection(r->>'token',ARRAY[e]);"
        + "IF (SELECT right(a.piece_number,6)::int-right(b.piece_number,6)::int FROM journal_entries a,journal_entries b WHERE a.id=e AND b.id=e2)<>1 THEN RAISE EXCEPTION 'trou'; END IF;");
  }

  @Test void wholeBatchTransfersEveryModuleItContains() {
    scenario(DEFER + "e:=pg_temp.make_entry('2043-01-05');" + RECEIPT
        + "IF (SELECT count(DISTINCT batch_id) FROM journal_entries WHERE id IN (e,e2))<>1 THEN RAISE EXCEPTION 'même lot attendu'; END IF;"
        + "r:=gl_transfer_selection_snapshot(NULL,ARRAY[(SELECT batch_id FROM journal_entries WHERE id=e)]);"
        + "IF r->'modules'<>'[\"AR\",\"TREASURY\"]'::jsonb THEN RAISE EXCEPTION 'modules %',r->'modules'; END IF;"
        + "r:=transfer_gl_selection(r->>'token',NULL,ARRAY[(SELECT batch_id FROM journal_entries WHERE id=e)]);"
        + "IF (r->>'posted')::int<>2 OR jsonb_array_length(r->'batches')<>1 THEN RAISE EXCEPTION 'transfert %',r; END IF;"
        + statusIs("e", "posted") + statusIs("e2", "posted"));
  }

  /** Le module entier se compense (rien à regrouper) ; la seule écriture choisie, elle, se regroupe : le calcul suit la sélection. */
  @Test void groupingFollowsTheSelectionNotTheWholeModule() {
    scenario(DEFER + "UPDATE gl_transfer_settings SET consolidation='account_period' WHERE tenant_id='" + A + "' AND module_code='TREASURY';"
        + "e:=pg_temp.make_entry('2043-02-01'); e2:=pg_temp.make_entry('2043-02-02',NULL,-100);"
        + "r:=gl_transfer_selection_snapshot(ARRAY[e]); IF jsonb_array_length(r->'rows')<>2 THEN RAISE EXCEPTION 'aperçu %',r->'rows'; END IF;"
        + "r:=transfer_gl_selection(r->>'token',ARRAY[e]); IF (r->>'grouped')::int<>1 THEN RAISE EXCEPTION 'regroupement %',r; END IF;"
        + statusIs("e", "consolidated") + statusIs("e2", "pending")
        + "IF (SELECT sum(l.debit) FROM journal_lines l JOIN gl_transfer_links x ON x.consolidated_entry_id=l.entry_id WHERE x.source_entry_id=e)<>100 THEN RAISE EXCEPTION 'montant'; END IF;"
        // Prises ensemble, deux écritures qui se compensent restent détaillées : pas de regroupement vide.
        + "e:=pg_temp.make_entry('2043-02-03'); r:=gl_transfer_selection_snapshot(ARRAY[e,e2]);"
        + "r:=transfer_gl_selection(r->>'token',ARRAY[e,e2]); IF (r->>'posted')::int<>2 THEN RAISE EXCEPTION 'détail %',r; END IF;");
  }

  @Test void selectionIsRefusedWhenStaleOrNotPending() {
    scenario(DEFER + "e:=pg_temp.make_entry('2043-03-01'); e2:=pg_temp.make_entry('2043-03-02'); r:=gl_transfer_selection_snapshot(ARRAY[e]);"
        // Un jeton vaut pour sa sélection, pas pour une autre.
        + "BEGIN PERFORM transfer_gl_selection(r->>'token',ARRAY[e,e2]); RAISE EXCEPTION 'autre sélection acceptée'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;"
        + "UPDATE gl_accounts SET reconcilable=NOT reconcilable WHERE tenant_id='" + A + "' AND code='521';"
        + "UPDATE gl_transfer_settings SET batch_mode='append' WHERE false;"
        + "PERFORM transfer_gl_selection(gl_transfer_selection_snapshot(ARRAY[e])->>'token',ARRAY[e]);"
        + "BEGIN PERFORM gl_transfer_selection_snapshot(ARRAY[e,e2]); RAISE EXCEPTION 'écriture déjà transférée acceptée'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;"
        + "BEGIN PERFORM gl_transfer_selection_snapshot(NULL,ARRAY[gen_random_uuid()]); RAISE EXCEPTION 'lot inconnu accepté'; EXCEPTION WHEN SQLSTATE 'QG040' THEN NULL; END;"
        // Une autre société ne voit ni n'atteint l'écriture.
        + "PERFORM test_support.grant_role('" + PostgresFixture.BETA_USER + "','admin',(SELECT tenant_id FROM profiles WHERE id='" + PostgresFixture.BETA_USER + "'));"
        + "PERFORM set_config('request.jwt.claim.sub','" + PostgresFixture.BETA_USER + "',true);"
        + "BEGIN PERFORM gl_transfer_selection_snapshot(ARRAY[e2]); RAISE EXCEPTION 'fuite entre sociétés'; EXCEPTION WHEN SQLSTATE 'QG040' OR insufficient_privilege THEN NULL; END;");
  }

  @Test void selectionIsAllOrNothing() {
    scenario(DEFER + "e:=pg_temp.make_entry('2043-04-01');" + RECEIPT + "r:=gl_transfer_selection_snapshot(ARRAY[e,e2]);"
        + "UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + A + "' AND module_name='Treasury';"
        + "BEGIN PERFORM transfer_gl_selection(r->>'token',ARRAY[e,e2]); RAISE EXCEPTION 'module inactif transféré'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;"
        + statusIs("e", "pending") + statusIs("e2", "pending"));
  }

  // ─── V494 : écritures manuelles en brouillon, comptabilisées ensemble ───

  private static String draft(String target, int debit, int credit) {
    return target + ":=(create_journal_entry(jsonb_build_object('entry_number','MAN-'||gen_random_uuid(),'entry_date','2043-05-10'),jsonb_build_array("
        + "jsonb_build_object('account_id',(SELECT id FROM gl_accounts WHERE tenant_id='" + A + "' AND code='601'),'debit'," + debit + "),"
        + "jsonb_build_object('account_id',(SELECT id FROM gl_accounts WHERE tenant_id='" + A + "' AND code='521'),'credit'," + credit + ")),false)->>'id')::uuid;";
  }

  @Test void manualDraftsPostTogetherAndRefusedOnesStayDraft() {
    scenario("SET LOCAL ROLE authenticated;" + draft("e", 100, 100) + draft("e2", 100, 90)
        + "IF (SELECT count(*) FROM post_manual_journal_entries(ARRAY[e,e2],true) x WHERE x.outcome='posted')<>1 THEN RAISE EXCEPTION 'vérification'; END IF;"
        + statusIs("e", "draft")
        + "SELECT jsonb_object_agg(x.entry_id,x.outcome) INTO r FROM post_manual_journal_entries(ARRAY[e,e2]) x;"
        + "IF r->>e::text<>'posted' OR r->>e2::text<>'refused' THEN RAISE EXCEPTION 'résultat %',r; END IF;"
        + statusIs("e", "posted") + statusIs("e2", "draft")
        // Rejouer ne comptabilise pas deux fois.
        + "IF (SELECT x.outcome FROM post_manual_journal_entries(ARRAY[e]) x)<>'refused' THEN RAISE EXCEPTION 'double'; END IF;");
  }

  @Test void manualDraftsAboveTheThresholdAreSubmittedNotPosted() {
    scenario("INSERT INTO gl_control_settings(tenant_id,manual_approval,manual_approval_threshold) VALUES ('" + A + "',true,500)"
        + " ON CONFLICT(tenant_id) DO UPDATE SET manual_approval=true,manual_approval_threshold=500; SET LOCAL ROLE authenticated;"
        + draft("e", 100, 100) + draft("e2", 900, 900)
        + "SELECT jsonb_object_agg(x.entry_id,x.outcome) INTO r FROM post_manual_journal_entries(ARRAY[e,e2]) x;"
        + "IF r->>e::text<>'posted' OR r->>e2::text<>'submitted' THEN RAISE EXCEPTION 'résultat %',r; END IF;"
        + statusIs("e2", "draft") + "IF (SELECT approval_status FROM journal_entries WHERE id=e2)<>'submitted' THEN RAISE EXCEPTION 'non soumise'; END IF;");
  }

  @Test void selectionRoutesFollowTheTransferRight() throws Exception {
    String body = "{\"entries\":[\"" + java.util.UUID.randomUUID() + "\"]}";
    for (String path : new String[] {"/api/v1/gl/transfers/selection/preview", "/api/v1/gl/journal-entries/post"}) {
      mvc.perform(post(path).contentType("application/json").content(body)).andExpect(status().isUnauthorized());
      mvc.perform(post(path).with(jwt().jwt(b -> b.subject(USER))).contentType("application/json").content(body)).andExpect(status().is(422));
      mvc.perform(post(path).with(jwt().jwt(b -> b.subject(PostgresFixture.BETA_USER))).contentType("application/json").content(body)).andExpect(status().isForbidden());
    }
  }
}
