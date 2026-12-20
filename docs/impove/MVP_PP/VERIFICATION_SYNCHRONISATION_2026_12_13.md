# Verification de synchronisation QERP ? 2026-12-13

## Etat verifie

- GitHub main actualise : `3c2197fbb86141042e9f5cae07f43da2f9b3ef90` (PR #40).
- Branche de travail : `e4fb23f19660165a69ec11ad1e9d3b10ee00537a` (ancienne branche WIP), avec des modifications locales conservees.
- Cloud : 204 migrations au registre ; aucune migration de main manquante, aucune empreinte differente et aucune migration cloud inconnue de main.
- Catalogue cloud : 18 modules, dont Maintenance. Production et les objets `production_bom` / `core_sites` sont absents.
- Branche locale : 43 migrations cloud absentes du dossier local ; les migrations communes ont les memes empreintes.
- Production : cinq migrations locales en attente. Versions Flyway reservees V271-V275 apres Maintenance V270 (anciens numeros locaux V204-V208 en conflit avec main). Jumelles Supabase conservees.

## Limites et suite necessaire

Le cloud est a jour avec main, mais le workspace et le module Production ne sont pas synchronises avec cette version. Ne pas lancer le script global de deploiement depuis cette ancienne branche. Il faut integrer le travail local a main, qualifier les cinq migrations PP contre le schema courant, puis deployer sous autorisation applicable. Aucune migration ni donnee cloud n'a ete modifiee pendant ce controle. Le dump du schema cloud a ete interrompu apres blocage ; aucune repetition de la qualification SQL contre V270 n'est revendiquee.

Les ecrans Maintenance ont ete recuperes de main dans l'apercu. Controle precedent : TypeScript passe, 51 tests cibles passent, trois modules Maintenance servis HTTP 200. Ces controles ne remplacent pas une recette navigateur avec connexion et droits reels.

## Migrations deja deployees absentes de la branche locale

- `20261203090000_paie_mode_de_reglement_par_salarie.sql`
- `20261203110000_pieces_jointes_dossier_salarie.sql`
- `20261203130000_paie_ventilation_analytique.sql`
- `20261204010000_paie_ventilation_frontiere_module.sql`
- `20261204030000_rh_import_simulation_journal.sql`
- `20261204050000_paie_historique_rubriques.sql`
- `20261204090000_paie_cumuls_annuels_bulletin.sql`
- `20261204110000_paie_mois_depart_cumuls.sql`
- `20261204130000_paie_net_a_payer_par_salarie.sql`
- `20261204150000_paie_declarations_sociales_fiscales.sql`
- `20261204170000_paie_corrections_revue_pr19.sql`
- `20261205010000_bon_de_commande_formats.sql`
- `20261205020000_bon_de_commande_champs_vides.sql`
- `20261205030000_commandes_import_separees.sql`
- `20261205140000_garde_modeles_bon_de_commande.sql`
- `20261205150000_categorie_tec_par_article.sql`
- `20261208080000_assets_sensitive_amounts.sql`
- `20261208081000_assets_movement_history.sql`
- `20261208082000_assets_opening_import.sql`
- `20261208083000_assets_ar_invoice_disposal.sql`
- `20261208100000_rh_confidentialite.sql`
- `20261208101000_rh_calcul_obsolete.sql`
- `20261208102000_rh_historique.sql`
- `20261208103000_rh_preparation_variables.sql`
- `20261208104000_paie_apercu_comptable_partage.sql`
- `20261209090000_rh_modeles_bulletins.sql`
- `20261209091000_rh_provenance_regles.sql`
- `20261209092000_rh_import_mise_a_jour_salaries.sql`
- `20261209093000_rh_import_propositions_mouvements.sql`
- `20261209100000_rh_avances_salariales.sql`
- `20261209110000_rh_registre_contrats.sql`
- `20261210100000_rh_avances_solde_affiche.sql`
- `20261210105000_role_comptable_avances_salariales.sql`
- `20261210120000_balance_agee_fournisseurs_a_date.sql`
- `20261211100000_immobilisations_fnp_et_quantites.sql`
- `20261211110000_rh_avances_plafond_et_annulation.sql`
- `20261211120000_import_plan_comptable_codes_completes.sql`
- `20261211130000_maintenance_socle_et_corrective.sql`
- `20261211130100_maintenance_objets_cycle_de_vie_gammes.sql`
- `20261211130200_maintenance_preventif_et_conditionnel.sql`
- `20261211130300_maintenance_planification_arrets_approvisionnement.sql`
- `20261211130400_maintenance_couts_fiabilite_indicateurs.sql`
- `20261211130500_maintenance_modele_de_temps_et_approbation_du_planning.sql`

## Migrations Production en attente

- `20261213120000_production_bom_drafts.sql`
- `20261213130000_production_bom_review.sql`
- `20261213140000_production_bom_structure.sql`
- `20261213150000_production_bom_late_replay.sql`
- `20261213160000_production_bom_aggregated_requirements.sql`
