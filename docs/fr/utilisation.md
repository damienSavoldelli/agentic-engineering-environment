# Utilisation progressive

Équivalent utilisateur du [guide anglais](../guides/usage-methodology.md),
version `0.1.0-rc.1`. Commencer par une mission directe avec le contrat
`.aee/kit/templates/missions/native.md` : objectif, autorité, entrées utiles,
sorties, critères, budget et règle d'arrêt. Le cadre Frame / Deliver / Check
fonctionne sans méthodologie externe. AIDD reste une intégration facultative qui
exige des ressources externes relues et autorisées.

Les profils Explorer, Executor, Validator et Reviewer sont disponibles dans
`agents/`. Déléguer proportionnellement, transmettre le contexte minimal et réutiliser
les preuves seulement dans leur périmètre valide. Validator et Reviewer contrôlent
le même candidat figé ; une correction renouvelle les contrôles concernés.

Le [mode natif](../../orchestration/native/README.md) utilise les capacités du harness ;
les profils restent dormants jusqu'à une inscription manuelle explicite adaptée à
la version du CLI. Le [moteur programmatique](../../orchestration/programmatic/README.md)
requiert Node.js 22+ et des CLI natifs déjà autorisés. Ne pas lancer une session réelle
comme simple test d'installation. Les permissions natives et la décision humaine
de fusion restent applicables.

La télémétrie est facultative, les états inconnus restent inconnus et aucune économie
de quota d'abonnement n'est démontrée. RTK et Context Mode sont externes, expérimentaux
et désactivés. Consulter les [limites](../compatibility.md), la
[sécurité](../guides/security-quality.md) et les [mesures](../guides/observability-finops.md)
avant activation. Les guides techniques anglais font référence.
