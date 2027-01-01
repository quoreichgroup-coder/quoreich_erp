# Guide utilisateur : CRM

## De l'affaire à la commande

1. **CRM → Transactions → Nouvelle** : nom, contact, montant, devise, date de clôture prévue. La probabilité est proposée selon l'étape.
2. Glissez la carte d'une étape à l'autre, ou ouvrez la fiche pour changer l'étape.
3. Dans la fiche, onglet **Conversion** : choisissez le client, vérifiez les lignes et la TVA, puis **Convertir en devis**. Le devis est dans la devise de l'affaire.
4. **Convertir en bon de commande** crée la commande. Quand elle est confirmée, l'affaire passe à « Gagné ».

## Retrouver une affaire

- **Pipeline** montre les étapes en colonnes, **Liste** se trie et se filtre. Au téléphone, la liste s'ouvre d'abord.
- Cherchez par nom, numéro, client, contact ou responsable. Filtrez par état, étape, devis et responsable.
- Actions groupées : cochez des affaires, puis changez l'étape, le responsable, ou archivez. Seules les lignes affichées sont concernées.
- L'adresse de la page garde l'affaire ouverte : copiez-la pour l'envoyer à un collègue.
- Depuis le **Tableau de bord**, un chiffre ou une étape ouvre la liste correspondante.

## Rappels et contrôle

- **Rappels et activités** : à faire, en retard, terminés. Cliquez sur l'affaire ou le contact pour l'ouvrir, puis **Marquer terminé**.
- **CRM → Contrôle** : qui a changé un rôle, une étape ou un responsable. **Aperçu export** montre les lignes avant le téléchargement.

## Affaire perdue, close ou archivée

- Passer à « Perdu » demande un motif, choisi dans la liste de la société. Une précision est possible.
- Une affaire gagnée ou perdue est verrouillée. **Rouvrir l'affaire** demande un motif et le droit de conversion. C'est refusé si la commande est confirmée.
- Une affaire qui a un devis ne se supprime pas : archivez-la. Elle ne compte plus dans les totaux.

## Montants

- Un agent voit le montant de ses affaires. Les autres affichent « ••••• ».
- Dès qu'un devis existe, le montant et la devise viennent du devis.
- Les totaux sont en devise de la société. « Montant masqué » ou « sans cours de change » indique ce qui n'est pas compté. Pour un cours absent : **Paramètres → Devises et cours**.

## Prévisions et résultats

« Rapports » a trois onglets. Le choix du responsable s'applique aux trois.

- **Prévision** : les affaires en cours, par mois de clôture prévue et par responsable. La valeur pondérée tient compte de la probabilité. « Date dépassée » montre les affaires dont la date est à revoir.
- **Gagné et perdu** : les affaires closes sur la période choisie, le taux de gain, les motifs de perte et les résultats par responsable.
- **Par étape** : toutes les affaires non archivées, étape par étape.

Cliquez sur une ligne : la liste s'ouvre sur les affaires comptées, avec le même total. « Retirer ce filtre » revient à la liste complète. CSV, Excel et PDF exportent le tableau affiché.

## Réglages (administrateur CRM)

**CRM → Paramètres → Règles de vente** : gain à la commande, devis exigé pour gagner, motif de perte, affaires des collègues, validité d'un devis. Plus bas, les rôles s'attribuent en choisissant un membre. Une personne ne peut pas être Agent et Responsable.

**CRM → Paramètres → Listes de la société** : étapes (avec leur probabilité), sources, motifs de perte et types d'activité.

- Ajoutez, renommez, ordonnez avec les flèches, puis **Enregistrer la liste**.
- Une valeur déjà utilisée ne se supprime pas : désactivez-la. Une étape désactivée reste visible tant qu'elle contient une affaire.
- « Gagné » et « Perdu » se renomment seulement.

Chaque affaire reçoit un numéro, par exemple AFF-2026-00012. Son format se règle dans **Paramètres → Numérotation des pièces**.

## Contacts et clients

**CRM → Données de base** : chaque contact a un commercial et, s'il en a un, un client. Sans client, c'est un prospect.

- **Même e-mail** : un e-mail ne sert qu'à un contact. Le message indique qui l'utilise déjà. La règle se désactive dans **Règles de vente**.
- **Doublons** : « Voir les doublons », cochez les fiches d'une même personne, puis **Fusionner**. Choisissez la fiche à garder : elle reçoit les affaires et les activités des autres.
- **Nouveau client** : ouvrez le contact, **Proposer comme client**, complétez, envoyez. La demande arrive dans l'onglet **Clients à valider**.
- **Valider** (droit de gérer les fiches clients) : créez la fiche, rattachez à un client existant, ou refusez avec un motif. Les affaires ouvertes du contact reçoivent ce client.
- **Changer de commercial** : cochez les contacts, puis **Affecter à…**.
- **Anonymiser** : efface le nom, les coordonnées, les notes et le texte des activités du contact. Sans retour possible. Les affaires restent : relisez leurs notes si la personne y est citée.

## Cartes de visite

**CRM → Données de base** :

- **Ma carte** : votre nom, votre société et, si les RH les ont saisis, votre fonction et votre téléphone sont déjà là. Vérifiez, corrigez, enregistrez.
- **Partager** : la personne scanne le QR code avec l'appareil photo de son téléphone et enregistre le contact. Aucun Internet n'est nécessaire. **Fichier contact (.vcf)** se joint à un message.
- **Imprimer** : la carte montre son recto et son verso. **PDF pour l'imprimeur** : 85 × 55 mm avec marge de coupe. **PDF A4, 10 cartes** : pour votre imprimante, en recto verso à 100 %, retourné sur le bord long. **Image** : pour l'envoyer.
- **Carte d'un contact** : ouvrez sa fiche, puis **QR code**. Ses notes n'y sont jamais. Télécharger demande le droit d'exporter.
- **Scanner une carte** : caméra, image d'un QR code ou fichier .vcf. La fiche s'ouvre préremplie : vérifiez, puis enregistrez. Si l'e-mail est déjà connu, ouvrez la fiche existante.
- **Caméra absente** : elle marche surtout avec Chrome sur Android. Sur iPhone, demandez le fichier .vcf.
- **Réglages** (administrateur CRM) : **CRM → Paramètres → Cartes de visite** pour proposer ou non les cartes, choisir les informations montrées, donner le site de la société et choisir le modèle (Classique, Moderne, Élégant) et la couleur. L'adresse et le logo viennent de **Paramètres → Société**.

## Importer des contacts

Un e-mail déjà utilisé dans la société est signalé avant l'envoi : la ligne n'est pas importée.


La colonne « source » doit contenir une valeur active de la liste. Une source inconnue est signalée ligne par ligne : corrigez le fichier ou ajoutez la source dans les paramètres.
