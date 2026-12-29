# Utilisation quotidienne d'AEE

Guide pratique en français pour un usage quotidien, personnel ou professionnel. Il
porte sur l'état INT-09C (86 commandes canoniques implémentées) et sur les
restrictions établies par la [qualification INT-09C.6E](../../qualification/int09c6e.md).
La référence exacte reste le [contrat CLI](../cli-contract.md) (anglais) et
`aee help`. Ce guide ne duplique pas la référence complète.

Légende des statuts utilisée ci-dessous :

| Statut | Signification |
| --- | --- |
| **Implémenté** | Commande câblée et testée sur fixtures isolées |
| **Qualifié en réel** | Observé avec un harness authentifié par abonnement (INT-09C.6E) |
| **Natif uniquement** | Fourni par Claude Code, Codex ou AIDD, sans commande AEE |
| **Non pris en charge** | Refusé explicitement par AEE |
| **Expérimental** | Disponible uniquement sur sélection explicite |
| **Non vérifié** | Ni qualifié sur fixtures, ni observé en réel |

L'environnement observé (Claude Code 2.1.326, codex-cli 0.180.0, AIDD 5.9.0, macOS)
n'est **pas** une garantie de compatibilité universelle.

## 1. Prérequis et point d'entrée

- Node.js 22+ : seul runtime requis par les commandes canoniques, cycle de vie, configuration
  et statusline Claude compris (INT-09E.3.2).
- Python 3.11+ seulement pour les formes historiques facultatives (`python3 aee …`).
- Claude Code et/ou Codex déjà installés et authentifiés **par abonnement**
  (`claude auth status`, `codex login status`). Aucune clé API, aucun changement
  automatique de modèle ou d'effort de raisonnement.

La façade historique facultative `python3 aee` conserve le sens rc.1 des premiers mots `install`, `status`,
`config`, `doctor`, `mission`, etc. Pour les formes canoniques de ce guide,
utiliser explicitement le CLI Node :

```sh
alias aee='node /chemin/relu/vers/aee/cli/aee.mjs'   # distribution relue
# ou, dans un projet installé : node .aee/kit/cli/aee.mjs
aee help
aee --json status
```

Chaque écriture propose `--dry-run` ; l'appliquer d'abord, puis confirmer avec
`--yes`. `--yes` ne satisfait jamais une autorisation métier.

## 2. Installation globale par harness (facultative)

**Implémenté.** Le side-car global est une copie dormante de la distribution, sous
une racine de configuration explicite et **absolue** (`$RACINE_CODEX`, chemin absolu choisi par
le propriétaire ; un chemin relatif est refusé) :

```sh
aee harness install codex --root "$RACINE_CODEX" --dry-run
aee harness install codex --root "$RACINE_CODEX" --yes
aee harness status codex --root "$RACINE_CODEX"
aee harness update codex --root "$RACINE_CODEX" --dry-run
```

La forme canonique écrit le marqueur `.aee/global-scope.json`, puis refuse toute
commande projet dans cette racine.

**Restriction : side-cars globaux historiques.** Un side-car créé par l'ancienne forme
`python3 aee install --global-harness H --global-root R` n'a pas de marqueur et ne peut
pas être distingué d'un projet.
- Le gérer uniquement avec la forme rc.1 du cycle de vie, `node scripts/lifecycle.mjs
  install|update|rollback|uninstall --global-harness H --global-root R` (Node seul ; équivalent
  historique facultatif `python3 scripts/aee.py …`).
- Aucune migration automatique n'existe.
- Ne **jamais** lancer de commande projet (`project`, `config`, `rules`, `integration`,
  `harness hook`, `agent profile`, `workflow`) depuis une racine de configuration de
  harness, ni avec `-C` pointé dessus.

Voir la [restriction](../cli-contract.md#int-09c6e2-legacy-global-sidecars-operational-restriction).

## 3. Initialiser un projet

**Implémenté, qualifié en réel** sur un projet jetable :

```sh
cd mon-projet
aee project status
aee project init --dry-run
aee project init --yes
aee project validate
```

Pour un projet existant, la même séquence ajoute uniquement `.aee/`. Les fichiers
utilisateur, `CLAUDE.md`, `AGENTS.md` et les réglages natifs ne sont pas modifiés.
Pour mettre à jour le kit : `aee project update --dry-run`, puis `--yes`.

## 4. Configuration et diagnostic

```sh
aee config show
aee config get mode
aee config set methodology aidd --dry-run
aee config set methodology aidd --yes
aee config diff            # défaut, projet, valeur effective et sa source
aee config validate
aee status                 # capacités : installé / configuré / inscrit / activé / qualifié
aee doctor                 # pass / warn / fail / unknown, avec une action suivante
aee permissions show
aee permissions check
```

`config set` applique une seule clé à la fois et conserve un instantané rc.1. Si le
kit installé diffère de la distribution (`version-skew`), lancer d'abord
`aee project update`. `doctor` peut laisser des points `unknown` (sandbox Codex,
approbations) : ce n'est pas un échec.

## 5. Règles globales et locales

**Implémenté**, en lecture seule ; aucune réécriture automatique :

```sh
aee rules list
aee rules show claude-code:project:CLAUDE.md
aee rules audit
aee rules list --scope global --harness claude-code --root "$RACINE_CLAUDE"
aee rules backup --scope project
aee rules diff SNAPSHOT
aee rules propose claude-code:project:CLAUDE.md aee-policy --file section.md --dry-run
```

`rules propose` écrit seulement une proposition sous `.aee/rules/proposals/`. La
restauration (`aee rules restore SNAPSHOT --scope project --dry-run`) exige un plan
confirmé et lié aux empreintes, et elle sauvegarde d'abord le contenu courant.

## 6. Claude Code : profils et hook

**Implémenté et qualifié en réel.** Inscription, découverte par Claude Code, utilisation
effective du profil `aee-executor` et invocation du hook ont été observées :

```sh
aee agent profile register executor --harness claude-code --scope project --dry-run
aee agent profile register executor --harness claude-code --scope project --yes
aee harness hook register mission-admission --harness claude-code --scope project --dry-run
aee harness hook register mission-admission --harness claude-code --scope project --yes
aee agent profile list
aee harness hook list
```

Restrictions :
- Le hook exécute `node "$CLAUDE_PROJECT_DIR"/orchestration/native/mission.mjs hook …`.
  Il exige l'**arborescence d'exécution complète** du kit AEE à la racine du projet
  (`orchestration/`, `core/`, `observability/`…), et pas seulement `mission.mjs`.
  Il lit la mission de `.aee/native/current`.
- Un hook qui échoue (code de sortie 1) est **non bloquant** dans Claude Code : le
  lancement du sous-agent continue sans admission.
- **Inscription ≠ activation ≠ application.** L'application reste consultative
  (`budget.enforced: false`), limitée aux lancements de sous-agents. Seule la clôture
  native classe une observation de hook comme `verified`.

## 7. Codex : usage natif et limites

- **Non pris en charge par AEE :** l'inscription de profils et de hooks Codex est
  refusée. Utiliser les capacités natives de Codex : `AGENTS.md`, plugins, skills.
- **Natif uniquement, qualifié en réel :** une exécution `codex exec` en lecture seule,
  admise au préalable par une mission native.
- Le sandbox natif d'un projet non approuvé est `read-only`. Ne jamais le contourner
  (aucun indicateur `--sandbox`, aucune option de contournement).
- **Non qualifié :** l'exécuteur AEE (`aee workflow run`) avec Codex. L'exécuteur exige
  des fichiers de sortie déclarés, qu'un sandbox en lecture seule ne permet pas
  d'écrire.

## 8. Quota et admission

```sh
aee quota read --harness claude-code
aee quota status
aee mission begin --dir .aee/missions/ma-mission --budget budget.json --task "Ma tâche" --gates validator,reviewer
aee mission admit --dir .aee/missions/ma-mission --phase execution
```

Règles :
- Le budget suit le format existant : plafonds en points consommés depuis la ligne de
  base, réserves, fraîcheur maximale, sources `native`.
- `mission admit` enregistre la décision. Un refus (code de sortie 3) est obligatoire
  pour la phase et **interdit l'exécution**.
- Vérifier la **décision structurée** (`admit: true`, aucune raison), pas seulement le
  code de sortie, et lier l'admission à l'exécution dans une même étape conditionnelle.
  Ne jamais enchaîner admission et lancement avec `;`.
- Une réinitialisation inattendue d'une fenêtre provoque un refus. Déclarer alors une
  **nouvelle** mission avec une nouvelle ligne de base ; le renouvellement (D4.2)
  n'existe pas.
- `aee mission admit --phase execution --dry-run` est consultatif. Il exige un
  instantané valide déjà disponible : il n'en acquiert aucun.
- Les pourcentages d'abonnement sont des mouvements à l'échelle du compte, jamais des
  jetons ni des économies.
- Observation indisponible ou périmée : suivre le
  [parcours d'observation manuelle](../guides/daily-workflow.md#quota-observation-owner-path)
  (`aee quota record --file …` en forme canonique Node ; formes historiques facultatives
  `python3 aee quota manual --file …`, `python3 aee quota prefer-manual …`). Une
  observation manuelle n'établit jamais une consommation mesurée.

## 9. Préparer, valider et exécuter un workflow

**Qualifié en réel avec Claude Code** (moteur `programmatic` explicite) :

```sh
aee workflow validate plan.json
aee workflow show plan.json
aee workflow run plan.json --dry-run
aee workflow run plan.json --timeout 15m
aee session status
```

Chaque mission du plan déclare ses entrées, ses sorties (fichiers obligatoires) et ses
critères. Claude reçoit seulement `Edit(./<sortie>)`. Une interruption laisse les
descendants `unobserved` et exige une réconciliation (`aee session status`) avant
toute relance. Effect reste expérimental et Paseo désactivé (refus explicite).

## 10. Cycle de mission et preuves

```sh
aee mission status --dir .aee/missions/ma-mission
aee mission freeze --dir .aee/missions/ma-mission     # candidat commit propre uniquement
# Projet hôte (INT-09E E-18) : racine Git du projet, contrôle JavaScript déclaré et commité dans le candidat
aee -C ~/mon-projet mission freeze --dir ~/mon-projet/.aee/missions/ma-mission --check checks/structure.mjs
aee mission gate --dir .aee/missions/ma-mission --role validator --verdict pass --candidate SHA
aee mission close --dir .aee/missions/ma-mission --candidate SHA --admit
aee evidence list
aee evidence verify
```

Avec `--check`, le gel porte sur le projet désigné par `-C` (par défaut le répertoire courant ;
racine de son worktree Git, distincte du programme AEE) : le candidat est son commit HEAD propre et
le contrôle est un fichier `.mjs`, `.cjs` ou `.js` relatif au projet, commité dans le candidat, sans
`..` ni lien symbolique, exécuté par Node sans shell, dans le délai et la limite de sortie du gel, avec
vos permissions effectives (ce n'est pas un bac à sable). Ses octets doivent être ceux du blob commité,
sans filtres ni attributs Git ; son chemin, son SHA-256 et son blob sont enregistrés. Seul le fichier
déclaré est lié : les modules importés depuis des chemins ignorés ou extérieurs au projet ne le sont pas.
La base vaut `main` par défaut (`--base REF` sinon). Une fois liée, une mission n'accepte que des gels
de ce projet et de ce contrôle (un gel sans `--check` est aussi refusé), revérifiés par les gates et la
clôture. Sans `--check`, un kit installé refuse le gel.

Trois notions sont distinctes :
- la **clôture du runner** (closure `closed` d'un workflow) ;
- la **clôture de mission native** (`closed` seulement avec un candidat figé et toutes
  les portes déclarées réussies) ;
- la **qualification opérationnelle** (observations réelles).

Une mission sans candidat logiciel reste `incomplete`. Ne jamais fabriquer de candidat
ni de verdict.

## 11. Instantanés, retour arrière et reprise

**Implémenté** (fixtures) :

```sh
aee config snapshots list
aee config snapshots pin ID --yes
aee config snapshots unpin ID --dry-run
aee config snapshots prune --dry-run
aee config rollback --key mode --to snapshot-ID --dry-run      # une seule clé
aee config rollback --to TRANSACTION --dry-run                 # une transaction AEE
aee config rollback --to TRANSACTION --harness claude-code --scope project --yes   # fichiers .claude/
aee project rollback --dry-run
aee project recover --transaction ID --action revert --dry-run
```

Les fichiers natifs exigent le consentement exact `--harness claude-code --scope project`,
même en simulation. `unpin` retire seulement l'épinglage : les preuves incomplètes ou de
reprise restent protégées. Une dérive, un plan périmé ou un journal corrompu sont refusés.

## 12. Retrait propre

**Qualifié en réel :**

```sh
aee harness hook remove mission-admission --harness claude-code --scope project --yes
aee agent profile remove executor --harness claude-code --scope project --yes
aee project remove --dry-run
aee project remove --yes
```

`project remove` est refusé tant qu'AEE possède des inscriptions natives ; l'historique
et les preuves sont conservés. Restent ensuite un `settings.local.json` vidé
(`{"hooks":{"PreToolUse":[]}}`) et un dossier `.claude/agents/` vide. Les fichiers
étrangers ne sont jamais supprimés.

## 13. AIDD (facultatif)

- `config set methodology aidd` est **déclaratif** : rien n'est installé ni activé.
- Les ressources AIDD dépendent du **harness**. Dans l'environnement qualifié, AIDD est
  installé pour Codex (plugins `aidd-*`) et absent pour Claude Code.
- Découverte native, en lecture seule : `aidd doctor`, `aidd doctor --scope user`,
  `aidd plugin list`, et la liste des plugins activés de Codex.
- **Qualifié en réel :** une vérification (Check) en lecture seule via le skill
  `aidd-dev` `05-review`, dont la consommation de la procédure a été observée dans la
  trace native Codex.
- **Non qualifié :** un Frame/Deliver/Check entièrement piloté par AIDD.

AEE n'installe, ne met à jour et ne modifie jamais AIDD.

## 14. Dépannage et arrêts sûrs

| Situation | Action |
| --- | --- |
| `version-skew` | `aee project update --dry-run`, puis `--yes` |
| `scope-unverified` sur une racine globale | Side-car historique : forme historique uniquement |
| `global-sidecar` | Commande projet lancée dans une racine globale : changer de répertoire |
| `interrupted-transaction` | `aee config snapshots list`, puis `aee project recover --transaction ID --action revert --dry-run` |
| Admission refusée (code 3) | **Arrêter.** Aucune exécution, ni contournement, ni changement de politique |
| Exécution interrompue | `aee session status` ; réconcilier avant toute relance |
| Hook en erreur | Vérifier l'arborescence complète du kit à la racine ; l'admission n'a pas eu lieu |
| Ressource AIDD absente | Bloquer la partie AIDD ; ne rien installer implicitement |

RTK, Context Mode et la télémétrie restent facultatifs et inactifs par défaut.
