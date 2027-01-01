import type { Templates } from './en.ts'
import { frSingle } from './single/fr.ts'

// French puts a space before a colon. It is written \u00a0, so that no line starts with the colon.
export const fr: Templates = {
  invitation: {
    subject: 'Invitation à rejoindre {{companyName}} sur Reimbear',
    text: `Bonjour,

{{inviterName}} vous invite à rejoindre {{companyName}} sur Reimbear, où l’entreprise gère ses notes de frais.

Pour accepter, ouvrez ce lien\u00a0:

{{link}}

Ce lien est valable 7 jours. Si vous n’attendiez pas cette invitation, vous pouvez ignorer cet e-mail.`,
  },
  'verify-email': {
    subject: 'Confirmez votre adresse e-mail',
    text: `Bonjour,

Un compte Reimbear a été créé avec cette adresse e-mail. Pour confirmer que cette adresse est bien la vôtre, ouvrez ce lien\u00a0:

{{link}}

Ce lien est valable 24 heures. Si vous n’avez pas créé de compte, vous pouvez ignorer cet e-mail\u00a0: sans cette confirmation, le compte est inutilisable.`,
  },
  'reset-password': {
    subject: 'Réinitialisez votre mot de passe Reimbear',
    text: `Bonjour,

Nous avons reçu une demande de réinitialisation du mot de passe de votre compte Reimbear. Pour choisir un nouveau mot de passe, ouvrez ce lien\u00a0:

{{link}}

Ce lien est valable 1 heure. Si vous n’êtes pas à l’origine de cette demande, vous pouvez ignorer cet e-mail\u00a0: votre mot de passe reste inchangé.`,
  },
  'password-changed': {
    subject: 'Votre mot de passe Reimbear a été modifié',
    text: `Bonjour,

Le mot de passe de votre compte Reimbear a été modifié. Par sécurité, les sessions ouvertes sur d’autres appareils que celui utilisé pour cette modification ont été fermées.

Si vous êtes à l’origine de cette modification, vous n’avez rien à faire. Sinon, réinitialisez immédiatement votre mot de passe depuis la page de connexion et prévenez un administrateur de votre entreprise.`,
  },
  'second-factor-changed': {
    subject: 'Votre second facteur Reimbear a été modifié',
    text: `Bonjour,

Le second facteur de votre compte Reimbear a été configuré ou réinitialisé, ou vos codes de secours ont été remplacés. Si le second facteur a été réinitialisé, vous devrez en configurer un nouveau lors de votre prochaine connexion.

Si vous avez effectué ou demandé cette modification, vous n’avez rien d’autre à faire. Sinon, réinitialisez immédiatement votre mot de passe depuis la page de connexion, puis prévenez un administrateur de votre entreprise.`,
  },
  'sso-linked': {
    subject: 'Vous pouvez désormais vous connecter via {{companyName}}',
    text: `Bonjour,

Votre compte Reimbear est maintenant associé à l’authentification unique de l’entreprise {{companyName}}. Vous pouvez désormais vous connecter avec votre compte professionnel.

Si cette association ne fait pas suite à une connexion de votre part, prévenez immédiatement un administrateur de l’entreprise {{companyName}}.`,
  },
  'sso-stopped': {
    subject: 'Il vous faut un mot de passe pour ouvrir {{companyName}}',
    text: `Bonjour,

L’entreprise {{companyName}} n’utilise plus l’authentification unique qui vous ouvrait Reimbear, et votre compte n’a pas encore de mot de passe. Tout ce que vous avez enregistré est toujours là.

Pour choisir un mot de passe, ouvrez cette page et saisissez votre adresse e-mail. Vous recevrez un lien\u00a0:

{{link}}

Connectez-vous ensuite avec votre nouveau mot de passe. Il vous sera demandé une seule fois de configurer un second facteur, avec une application d’authentification sur votre téléphone.`,
  },
  'use-company-sign-in': {
    subject: 'Connectez-vous à Reimbear via {{companyName}}',
    text: `Bonjour,

Nous avons reçu une demande de nouveau mot de passe pour votre compte Reimbear. Vous n’en avez pas besoin\u00a0: vous vous connectez avec votre compte professionnel, via {{companyName}}.

Ouvrez la page de connexion, saisissez votre adresse e-mail professionnelle actuelle et choisissez l’authentification unique de votre entreprise\u00a0:

{{link}}

Si cela ne fonctionne pas, contactez un administrateur de l’entreprise {{companyName}}. Si vous n’êtes pas à l’origine de cette demande, vous pouvez ignorer cet e-mail.`,
  },
  'alert-admin-added': {
    subject: 'Nouvel administrateur chez {{companyName}}',
    text: `Bonjour,

Une personne a reçu le rôle d’administrateur chez {{companyName}} sur Reimbear. Elle peut désormais gérer les membres, les rôles et les paramètres.

Si ce changement était prévu, vous n’avez rien à faire. Sinon, consultez le journal d’activité pour savoir qui l’a effectué, puis retirez ce rôle dans la liste des membres.`,
  },
  'alert-admin-removed': {
    subject: 'Rôle d’administrateur retiré chez {{companyName}}',
    text: `Bonjour,

Une personne n’est plus administrateur chez {{companyName}} sur Reimbear\u00a0: elle a perdu ce rôle ou a été retirée de l’entreprise.

Si ce changement était prévu, vous n’avez rien à faire. Sinon, les administrateurs peuvent voir dans le journal d’activité qui l’a effectué. Si vous n’avez plus accès vous-même, adressez-vous à l’un d’eux.`,
  },
  'alert-sso-changed': {
    subject: 'Authentification unique\u00a0: paramètres modifiés chez {{companyName}}',
    text: `Bonjour,

Les paramètres d’authentification unique ou le droit à l’accès d’urgence ont été modifiés chez {{companyName}} sur Reimbear. Ils déterminent qui peut se connecter, et comment.

Si ce changement était prévu, vous n’avez rien à faire. Sinon, consultez le journal d’activité pour savoir qui l’a effectué et vérifiez immédiatement les paramètres.`,
  },
  'alert-emergency-access': {
    subject: 'Accès d’urgence utilisé chez {{companyName}}',
    text: `Bonjour,

Un administrateur de l’entreprise {{companyName}} a utilisé l’accès d’urgence à Reimbear\u00a0: il s’est connecté avec un mot de passe et un second facteur, alors que l’entreprise impose l’authentification unique. Cet accès prend fin au bout d’une heure au plus.

Si vous en connaissez la raison, vous n’avez rien à faire. Sinon, consultez le journal d’activité pour savoir de qui il s’agit et contactez immédiatement cette personne.`,
  },
  'alert-repeated-failures': {
    subject: 'Échecs de connexion répétés chez {{companyName}}',
    text: `Bonjour,

Plusieurs tentatives de connexion au compte Reimbear d’un membre de l’entreprise {{companyName}} ont échoué.

Consultez le journal d’activité pour savoir de quel compte il s’agit et demandez à cette personne si ces tentatives viennent d’elle. Si ce n’est pas le cas, elle doit changer immédiatement son mot de passe\u00a0: quelqu’un d’autre le connaît peut-être.`,
  },

  // The notices.
  'report-submitted': {
    subject: 'Une note de frais attend votre approbation',
    text: `Bonjour,

{{ownerName}} a envoyé la note de frais «\u00a0{{title}}\u00a0» d’un montant de {{amount}}. Elle attend votre approbation.

{{link}}`,
  },
  'approval-waiting': {
    subject: 'Une note de frais attend toujours votre approbation',
    text: `Bonjour,

La note de frais «\u00a0{{title}}\u00a0» de {{ownerName}}, d’un montant de {{amount}}, attend votre approbation depuis trois jours ouvrables.

{{link}}`,
  },
  'nobody-can-approve': {
    subject: 'Personne ne peut approuver une note de frais',
    text: `Bonjour,

{{ownerName}} a envoyé une note de frais que personne dans votre entreprise ne peut approuver. Elle reste en attente jusqu’à ce que quelqu’un le puisse.

Donnez le droit d’approuver les notes de frais à une autre personne que {{ownerName}}\u00a0:

{{link}}`,
  },
  'report-approved': {
    subject: 'Votre note de frais a été approuvée',
    text: `Bonjour,

{{actorName}} a approuvé votre note de frais «\u00a0{{title}}\u00a0» d’un montant de {{amount}}. La comptabilité la vérifie avant le remboursement.

{{link}}`,
  },
  'report-returned': {
    subject: 'Votre note de frais vous a été renvoyée',
    text: `Bonjour,

{{actorName}} vous a renvoyé votre note de frais «\u00a0{{title}}\u00a0» d’un montant de {{amount}}. Motif\u00a0: «\u00a0{{reason}}\u00a0».

Corrigez la note de frais, puis envoyez-la à nouveau\u00a0:

{{link}}`,
  },
  'approved-report-returned': {
    subject: 'Ce que vous avez approuvé a été renvoyé',
    text: `Bonjour,

{{actorName}} a renvoyé «\u00a0{{title}}\u00a0» de {{ownerName}}, d’un montant de {{amount}}, à cette personne, après votre approbation. Motif\u00a0: «\u00a0{{reason}}\u00a0».

Vous n’avez rien à faire pour le moment. Après correction et nouvel envoi, une nouvelle approbation sera nécessaire.

{{link}}`,
  },
  'report-to-review': {
    subject: 'Une note de frais est prête à être vérifiée',
    text: `Bonjour,

La note de frais «\u00a0{{title}}\u00a0» de {{ownerName}}, d’un montant de {{amount}}, a été approuvée. Vous pouvez maintenant la vérifier.

{{link}}`,
  },
  'report-corrected': {
    subject: 'La comptabilité a modifié un élément de votre note de frais',
    text: `Bonjour,

La comptabilité a modifié la façon dont votre note de frais «\u00a0{{title}}\u00a0», d’un montant de {{amount}}, est comptabilisée\u00a0: une catégorie, un projet ou la {{tax}}. Le montant reste le même.

Vous n’avez rien à faire. Ouvrez la note de frais pour voir ce qui a été modifié, et par qui\u00a0:

{{link}}`,
  },
  'report-reversed': {
    subject: 'Votre note de frais a été extournée',
    text: `Bonjour,

{{actorName}} a extourné votre note de frais «\u00a0{{title}}\u00a0» d’un montant de {{amount}} dans la comptabilité. Motif\u00a0: «\u00a0{{reason}}\u00a0».

Ce montant est déduit de ce que l’entreprise vous doit. Si certaines de ces dépenses doivent encore vous être remboursées, saisissez-les à nouveau dans une nouvelle note de frais.

{{link}}`,
  },
  'report-reimbursed': {
    subject: 'Vos frais ont été remboursés',
    text: `Bonjour,

Votre note de frais «\u00a0{{title}}\u00a0» d’un montant de {{amount}} a été marquée comme remboursée. Selon votre banque, l’argent peut mettre quelques jours à arriver.

{{link}}`,
  },
  ...frSingle,
  'expenses-submitted': {
    subject: '{{count}} dépenses attendent votre approbation',
    text: `Bonjour,

{{actorName}} a envoyé {{count}} dépenses. Elles attendent votre approbation.

{{link}}`,
  },
  'nobody-can-approve-expenses': {
    subject: 'Personne ne peut approuver {{count}} dépenses',
    text: `Bonjour,

{{actorName}} a envoyé {{count}} dépenses que personne dans votre entreprise ne peut approuver. Elles restent en attente jusqu’à ce que quelqu’un le puisse.

Donnez le droit d’approuver les dépenses à une autre personne que {{actorName}}\u00a0:

{{link}}`,
  },
  'reports-reimbursed': {
    subject: 'Vos frais ont été remboursés',
    text: `Bonjour,

Vos frais ont été marqués comme remboursés\u00a0: {{titles}}. Leur total est de {{amount}}, déduction faite de tout ce qui a été extourné. Selon votre banque, l’argent peut mettre quelques jours à arriver.

Votre relevé bancaire peut indiquer leurs numéros\u00a0: {{numbers}}.

{{link}}`,
  },
  'reports-settled': {
    subject: 'Vos frais ont été soldés',
    text: `Bonjour,

Le total de vos frais est de zéro, déduction faite de ce qui a été extourné\u00a0: {{titles}}. Ils sont soldés. Aucun montant ne vous est versé.

{{link}}`,
  },
  'comment-added': {
    subject: 'Nouveau commentaire sur une note de frais',
    text: `Bonjour,

{{actorName}} a commenté la note de frais «\u00a0{{title}}\u00a0». Pour lire le commentaire, ouvrez la note de frais\u00a0:

{{link}}`,
  },
  'comment-added-on-expense': {
    subject: 'Nouveau commentaire sur une dépense',
    text: `Bonjour,

{{actorName}} a commenté une dépense de la note de frais «\u00a0{{title}}\u00a0». Pour lire le commentaire, ouvrez la note de frais. Il se trouve à côté de la dépense\u00a0:

{{link}}`,
  },
  'expense-waiting': {
    subject: 'Certaines de vos dépenses ne sont dans aucune note de frais',
    text: `Bonjour,

Au moins une de vos dépenses n’est dans aucune note de frais depuis 30 jours. Une dépense n’est remboursée qu’une fois envoyée, seule ou dans une note de frais.

{{link}}`,
  },
  'bank-account-to-confirm': {
    subject: 'Un compte bancaire attend d’être confirmé',
    text: `Bonjour,

{{actorName}} a saisi un compte bancaire. Il n’est pas utilisé tant qu’une autre personne ne l’a pas confirmé.

Avant de le confirmer, demandez à cette personne, de vive voix ou par téléphone, s’il est correct.

{{link}}`,
  },
  'bank-account-entered': {
    subject: 'Un compte bancaire a été saisi',
    text: `Bonjour,

{{actorName}} a saisi un nouveau compte bancaire dans Reimbear. Il n’est pas utilisé tant qu’une autre personne ne l’a pas confirmé.

Si vous vous y attendiez, vous n’avez rien à faire. Sinon, prévenez immédiatement un administrateur de votre entreprise.

Vous pouvez consulter votre propre compte bancaire ici\u00a0:

{{link}}`,
  },
  'bank-account-changed': {
    subject: 'Votre compte bancaire a été modifié',
    text: `Bonjour,

{{actorName}} a confirmé votre nouveau compte bancaire. Vos frais sont désormais remboursés sur ce compte.

Si vous ne l’avez pas saisi vous-même, prévenez immédiatement un administrateur de votre entreprise.

Vous pouvez consulter votre compte bancaire ici\u00a0:

{{link}}`,
  },
  'bank-account-used-again': {
    subject: 'Votre ancien compte bancaire est de nouveau utilisé',
    text: `Bonjour,

{{actorName}} a indiqué que votre ancien compte bancaire est toujours correct, après le refus du nouveau. Vos frais sont désormais remboursés sur cet ancien compte.

S’il n’est plus le vôtre, saisissez à nouveau votre nouveau compte et prévenez immédiatement la comptabilité.

Vous pouvez consulter votre compte bancaire ici\u00a0:

{{link}}`,
  },
  'bank-account-refused': {
    subject: 'Votre compte bancaire a été refusé',
    text: `Bonjour,

{{actorName}} a refusé votre nouveau compte bancaire. Vos frais ne sont pas remboursés sur ce compte.

Demandez-lui pourquoi, puis saisissez à nouveau votre compte bancaire. Si vous ne l’avez pas saisi vous-même, prévenez immédiatement un administrateur de votre entreprise.

Vous pouvez saisir votre compte bancaire ici\u00a0:

{{link}}`,
  },
  'company-account-refused': {
    subject: 'Le compte bancaire de votre entreprise a été refusé',
    text: `Bonjour,

{{actorName}} a refusé le nouveau compte bancaire de votre entreprise. Aucun paiement ne part de ce compte.

Demandez-lui pourquoi, puis saisissez à nouveau le compte. Si vous ne l’avez pas saisi vous-même, prévenez immédiatement un administrateur de votre entreprise.

Vous pouvez saisir le compte ici\u00a0:

{{link}}`,
  },
  'batch-cancelled': {
    subject: 'Un paiement a été annulé',
    text: `Bonjour,

{{actorName}} a annulé le paiement {{batchNumber}} après le téléchargement de son fichier. Motif\u00a0: «\u00a0{{reason}}\u00a0».

Assurez-vous que personne n’envoie ce fichier à la banque\u00a0: ses notes de frais peuvent maintenant être payées avec un autre fichier.

{{link}}`,
  },
  'approval-rules-changed': {
    subject: 'Les règles d’approbation ont été modifiées',
    text: `Bonjour,

{{actorName}} a modifié les règles d’approbation des dépenses\u00a0: le montant au-delà duquel une seconde approbation est nécessaire, la personne qui la donne ou une règle qui bloque des dépenses.

Si ce changement était prévu, vous n’avez rien à faire. Sinon, vérifiez immédiatement les paramètres\u00a0:

{{link}}`,
  },
  'mileage-rate-changed': {
    subject: 'Une indemnité kilométrique a été modifiée',
    text: `Bonjour,

{{actorName}} a défini, modifié ou supprimé l’indemnité kilométrique propre à votre entreprise pour un véhicule. Elle détermine le montant remboursé pour les trajets avec un tel véhicule.

Si ce changement était prévu, vous n’avez rien à faire. Sinon, vérifiez les indemnités kilométriques\u00a0:

{{link}}`,
  },
  'reading-key-changed': {
    subject: 'La clé de lecture des justificatifs a été modifiée',
    text: `Bonjour,

{{actorName}} a défini ou remplacé la clé que Reimbear utilise pour lire les justificatifs. Les images des justificatifs sont envoyées au compte auquel cette clé appartient.

Si ce changement était prévu, vous n’avez rien à faire. Sinon, vérifiez immédiatement la clé\u00a0:

{{link}}`,
  },
  'reading-budget': {
    subject: 'Le budget de lecture des justificatifs a atteint {{percent}}\u00a0%',
    text: `Bonjour,

Votre entreprise a utilisé {{percent}}\u00a0% du budget de ce mois pour la lecture des justificatifs. À 100\u00a0%, les justificatifs ne sont plus lus jusqu’au mois suivant et chacun saisit ses dépenses à la main.

Vous pouvez modifier le budget dans les paramètres\u00a0:

{{link}}`,
  },
  'reading-stopped': {
    subject: 'Les justificatifs ne sont plus lus',
    text: `Bonjour,

Le fournisseur qui lit les justificatifs de votre entreprise refuse la clé, ou le crédit est épuisé. Tant que ce n’est pas résolu, chacun saisit ses dépenses à la main.

Vérifiez la clé dans les paramètres\u00a0:

{{link}}`,
  },
  'maps-key-changed': {
    subject: 'La clé qui mesure les distances a été modifiée',
    text: `Bonjour,

{{actorName}} a défini ou remplacé la clé que Reimbear utilise pour mesurer la distance des trajets. Les adresses des trajets sont recherchées avec le compte auquel cette clé appartient.

Si ce changement était prévu, vous n’avez rien à faire. Sinon, vérifiez immédiatement la clé\u00a0:

{{link}}`,
  },
  'maps-stopped': {
    subject: 'Les distances ne sont plus mesurées',
    text: `Bonjour,

Le fournisseur qui trouve les adresses et mesure la distance des trajets de votre entreprise refuse la clé. Tant que ce n’est pas résolu, chacun saisit la distance de ses trajets à la main.

Vérifiez la clé dans les paramètres\u00a0:

{{link}}`,
  },
}
