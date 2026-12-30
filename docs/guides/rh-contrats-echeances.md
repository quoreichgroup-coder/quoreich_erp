# Contrats et échéances RH

English version: [hr-contract-expiry.en.md](hr-contract-expiry.en.md).

Dans Employés, ouvrir **Contrats et échéances**. Le registre est documentaire : enregistrer un contrat ne modifie ni la date de sortie du salarié ni son calcul de paie. Les changements d'emploi restent des mouvements datés soumis à approbation.

1. Choisir le salarié : la date d'embauche préremplit le début ; la corriger selon le document signé.
2. Renseigner l'échéance si elle existe. Vide signifie sans échéance documentaire ; aucune durée légale n'est déduite.
3. Choisir, si disponible, un justificatif déjà ajouté dans les pièces jointes du dossier salarié. Le serveur vérifie la société et le salarié. Une pièce liée à l'historique ne peut plus être supprimée ou remplacée.
4. Enregistrer : la référence est attribuée par la numérotation serveur ; le type de contrat provient de l'état RH approuvé à la date de début, jamais du client.
5. Pour corriger ou tracer un avenant, utiliser **Réviser ce contrat** et renseigner un motif. La ligne précédente est conservée ; une seule révision successeure est autorisée. Une nouvelle révision part de la dernière ligne.

Dans **Paramètres RH / Paie → Contrats et échéances**, configurer le nombre de jours avant échéance pour signaler les lignes « À surveiller ». Vide désactive le rappel anticipé ; les lignes échues restent visibles. Il n'y a pas d'envoi automatique par email.

Le registre peut être filtré par salarié et exporté avec les boutons Excel, CSV et PDF existants. Le droit d'export habituel reste requis. Le dossier, les échéances et les justificatifs exigent des droits RH appropriés ; l'API revérifie systématiquement les droits et la société. Un enregistrement documentaire n'est pas une validation juridique.

La série `hr_employee_contract` utilise le mécanisme de numérotation existant. Les contrats historiques ne sont pas reconstruits automatiquement à partir de la fiche courante : les documents manquants doivent être enregistrés explicitement avec leurs dates et justificatifs.