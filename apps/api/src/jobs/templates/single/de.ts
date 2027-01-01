import type { SingleTemplates } from './en.ts'

export const deSingle: SingleTemplates = {
  'report-submitted-single': {
    subject: 'Eine Ausgabe wartet auf Ihre Genehmigung',
    text: `Guten Tag,

{{ownerName}} hat die Ausgabe „{{title}}“ über {{amount}} gesendet. Sie wartet auf Ihre Genehmigung.

{{link}}`,
  },
  'approval-waiting-single': {
    subject: 'Eine Ausgabe wartet weiterhin auf Ihre Genehmigung',
    text: `Guten Tag,

Die Ausgabe „{{title}}“ von {{ownerName}} über {{amount}} wartet seit drei Arbeitstagen auf Ihre Genehmigung.

{{link}}`,
  },
  'nobody-can-approve-single': {
    subject: 'Niemand kann eine Ausgabe genehmigen',
    text: `Guten Tag,

{{ownerName}} hat eine Ausgabe gesendet, die in Ihrem Unternehmen niemand genehmigen kann. Sie wartet, bis jemand dazu berechtigt ist.

Geben Sie einer anderen Person als {{ownerName}} das Recht, Ausgaben zu genehmigen:

{{link}}`,
  },
  'report-approved-single': {
    subject: 'Ihre Ausgabe wurde genehmigt',
    text: `Guten Tag,

{{actorName}} hat Ihre Ausgabe „{{title}}“ über {{amount}} genehmigt. Vor der Erstattung wird sie von der Buchhaltung geprüft.

{{link}}`,
  },
  'report-returned-single': {
    subject: 'Ihre Ausgabe wurde an Sie zurückgegeben',
    text: `Guten Tag,

{{actorName}} hat Ihre Ausgabe „{{title}}“ über {{amount}} an Sie zurückgegeben. Grund: „{{reason}}“.

Korrigieren Sie die Ausgabe und senden Sie sie erneut:

{{link}}`,
  },
  'report-to-review-single': {
    subject: 'Eine Ausgabe ist bereit zur Prüfung',
    text: `Guten Tag,

Die Ausgabe „{{title}}“ von {{ownerName}} über {{amount}} wurde genehmigt. Sie können sie jetzt prüfen.

{{link}}`,
  },
  'report-corrected-single': {
    subject: 'Die Buchhaltung hat etwas in Ihrer Ausgabe geändert',
    text: `Guten Tag,

Die Buchhaltung hat geändert, wie Ihre Ausgabe „{{title}}“ über {{amount}} verbucht wird: die Kategorie, das Projekt oder die {{tax}}. Der Betrag bleibt gleich.

Sie müssen nichts tun. Öffnen Sie die Ausgabe, um zu sehen, was geändert wurde und von wem:

{{link}}`,
  },
  'report-reversed-single': {
    subject: 'Ihre Ausgabe wurde storniert',
    text: `Guten Tag,

{{actorName}} hat Ihre Ausgabe „{{title}}“ über {{amount}} in der Buchhaltung storniert. Grund: „{{reason}}“.

Der Betrag wird von dem abgezogen, was das Unternehmen Ihnen schuldet. Falls Ihnen diese Ausgabe noch erstattet werden muss, erfassen Sie sie erneut.

{{link}}`,
  },
  'report-reimbursed-single': {
    subject: 'Ihre Ausgabe wurde erstattet',
    text: `Guten Tag,

Ihre Ausgabe „{{title}}“ über {{amount}} wurde als erstattet markiert. Je nach Bank kann es einige Tage dauern, bis das Geld eintrifft.

{{link}}`,
  },
  'comment-added-single': {
    subject: 'Neuer Kommentar zu einer Ausgabe',
    text: `Guten Tag,

{{actorName}} hat die Ausgabe „{{title}}“ kommentiert. Um den Kommentar zu lesen, öffnen Sie die Ausgabe:

{{link}}`,
  },
}
