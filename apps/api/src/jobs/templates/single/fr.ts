import type { SingleTemplates } from './en.ts'

export const frSingle: SingleTemplates = {
  'report-submitted-single': {
    subject: 'Une dépense attend votre approbation',
    text: `Bonjour,

{{ownerName}} a envoyé la dépense «\u00a0{{title}}\u00a0» d’un montant de {{amount}}. Elle attend votre approbation.

{{link}}`,
  },
  'approval-waiting-single': {
    subject: 'Une dépense attend toujours votre approbation',
    text: `Bonjour,

La dépense «\u00a0{{title}}\u00a0» de {{ownerName}}, d’un montant de {{amount}}, attend votre approbation depuis trois jours ouvrables.

{{link}}`,
  },
  'nobody-can-approve-single': {
    subject: 'Personne ne peut approuver une dépense',
    text: `Bonjour,

{{ownerName}} a envoyé une dépense que personne dans votre entreprise ne peut approuver. Elle reste en attente jusqu’à ce que quelqu’un le puisse.

Donnez le droit d’approuver les dépenses à une autre personne que {{ownerName}}\u00a0:

{{link}}`,
  },
  'report-approved-single': {
    subject: 'Votre dépense a été approuvée',
    text: `Bonjour,

{{actorName}} a approuvé votre dépense «\u00a0{{title}}\u00a0» d’un montant de {{amount}}. La comptabilité la vérifie avant le remboursement.

{{link}}`,
  },
  'report-returned-single': {
    subject: 'Votre dépense vous a été renvoyée',
    text: `Bonjour,

{{actorName}} vous a renvoyé votre dépense «\u00a0{{title}}\u00a0» d’un montant de {{amount}}. Motif\u00a0: «\u00a0{{reason}}\u00a0».

Corrigez la dépense, puis envoyez-la à nouveau\u00a0:

{{link}}`,
  },
  'report-to-review-single': {
    subject: 'Une dépense est prête à être vérifiée',
    text: `Bonjour,

La dépense «\u00a0{{title}}\u00a0» de {{ownerName}}, d’un montant de {{amount}}, a été approuvée. Vous pouvez maintenant la vérifier.

{{link}}`,
  },
  'report-corrected-single': {
    subject: 'La comptabilité a modifié un élément de votre dépense',
    text: `Bonjour,

La comptabilité a modifié la façon dont votre dépense «\u00a0{{title}}\u00a0», d’un montant de {{amount}}, est comptabilisée\u00a0: la catégorie, le projet ou la {{tax}}. Le montant reste le même.

Vous n’avez rien à faire. Ouvrez la dépense pour voir ce qui a été modifié, et par qui\u00a0:

{{link}}`,
  },
  'report-reversed-single': {
    subject: 'Votre dépense a été extournée',
    text: `Bonjour,

{{actorName}} a extourné votre dépense «\u00a0{{title}}\u00a0» d’un montant de {{amount}} dans la comptabilité. Motif\u00a0: «\u00a0{{reason}}\u00a0».

Ce montant est déduit de ce que l’entreprise vous doit. Si cette dépense doit encore vous être remboursée, saisissez-la à nouveau.

{{link}}`,
  },
  'report-reimbursed-single': {
    subject: 'Votre dépense a été remboursée',
    text: `Bonjour,

Votre dépense «\u00a0{{title}}\u00a0» d’un montant de {{amount}} a été marquée comme remboursée. Selon votre banque, l’argent peut mettre quelques jours à arriver.

{{link}}`,
  },
  'comment-added-single': {
    subject: 'Nouveau commentaire sur une dépense',
    text: `Bonjour,

{{actorName}} a commenté la dépense «\u00a0{{title}}\u00a0». Pour lire le commentaire, ouvrez la dépense\u00a0:

{{link}}`,
  },
}
