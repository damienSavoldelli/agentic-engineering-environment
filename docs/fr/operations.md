# Maintenance et dépannage

Équivalent utilisateur de la [source anglaise](../guides/operations.md),
version `0.1.0-rc.1`. Conserver une copie source relue pendant la désinstallation. Les commandes
canoniques n'exigent que Node.js 22+ :

```sh
node cli/aee.mjs --version
node cli/aee.mjs -C ../demo project update --dry-run
node cli/aee.mjs -C ../demo project update --yes
node cli/aee.mjs -C ../demo project rollback --dry-run
node cli/aee.mjs -C ../demo project rollback --yes
node cli/aee.mjs -C ../demo project remove --dry-run
node cli/aee.mjs -C ../demo project remove --yes
```

Formes historiques facultatives (Python 3.11+ et Node.js 22+) :
`python3 scripts/aee.py update|rollback|uninstall --project ../demo [--dry-run]`.

La mise à jour prend les fichiers et la version de la copie qui exécute la commande ;
obtenir et relire la nouvelle distribution séparément. La configuration installée est
conservée sauf avec `--config`. Une installation identique ne fait rien. Chaque
mutation conserve un instantané complet ; rollback restaure la mutation précédente,
et un second rollback revient en sens inverse. La désinstallation garde les fichiers
non gérés et l'historique privé ; rollback peut la restaurer. La suppression définitive
de cet historique est une action manuelle distincte du propriétaire.

En cas de conflit, sauvegarder les modifications et restaurer les octets gérés relus ;
aucun écrasement forcé. Une configuration invalide est rejetée avant écriture. Les
liens symboliques gérés sont refusés. Les outils externes ou inscriptions natives
ajoutés manuellement nécessitent leur propre retrait contrôlé.

Ne pas exécuter plusieurs commandes simultanément ni modifier le kit pendant une
opération. Il n'y a pas de verrou de concurrence ni transaction globale : après une
interruption, conserver `.aee` en privé, inspecter manifeste et historique, restaurer
manuellement un instantané complet, puis valider. Les empreintes détectent des
modifications mais ne constituent pas une signature de distribution.

KIT-02 établit une première adoption locale et une qualification comportementale
partielle ; les missions complètes de développement et les autres qualifications
restent à réaliser. Aucune qualification de production, de sécurité native complète
ou d'économie causale de quota n'est annoncée. Voir la [matrice](../compatibility.md)
et le [bilan d'adoption](../../qualification/README.md#kit-02-initial-real-world-adoption).
