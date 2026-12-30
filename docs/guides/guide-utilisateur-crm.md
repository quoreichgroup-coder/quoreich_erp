# Guide utilisateur : CRM

## De l'affaire à la commande

1. **CRM → Transactions → Nouvelle** : nom, contact, montant, devise, date de clôture prévue. La probabilité est proposée selon l'étape.
2. Glissez la carte d'une étape à l'autre, ou ouvrez la fiche pour changer l'étape.
3. Dans la fiche, onglet **Conversion** : choisissez le client, vérifiez les lignes et la TVA, puis **Convertir en devis**. Le devis est dans la devise de l'affaire.
4. **Convertir en bon de commande** crée la commande. Quand elle est confirmée, l'affaire passe à « Gagné ».

## Affaire perdue, close ou archivée

- Passer à « Perdu » demande un motif.
- Une affaire gagnée ou perdue est verrouillée. **Rouvrir l'affaire** demande un motif et le droit de conversion. C'est refusé si la commande est confirmée.
- Une affaire qui a un devis ne se supprime pas : archivez-la. Elle ne compte plus dans les totaux.

## Montants

- Un agent voit le montant de ses affaires. Les autres affichent « ••••• ».
- Dès qu'un devis existe, le montant et la devise viennent du devis.
- Les totaux sont en devise de la société. « Montant masqué » ou « sans cours de change » indique ce qui n'est pas compté. Pour un cours absent : **Paramètres → Devises et cours**.

## Réglages (administrateur CRM)

**CRM → Paramètres → Règles de vente** : gain à la commande, devis exigé pour gagner, motif de perte, affaires des collègues, validité d'un devis. Plus bas, les rôles s'attribuent en choisissant un membre. Une personne ne peut pas être Agent et Responsable.
