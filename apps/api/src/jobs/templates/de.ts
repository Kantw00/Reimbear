import type { Templates } from './en.ts'
import { deSingle } from './single/de.ts'

// The sentence after "Guten Tag," starts with a word that has a capital everywhere: Germany and Austria go on in
// lower case after the comma, Switzerland does not.
export const de: Templates = {
  invitation: {
    subject: 'Sie sind eingeladen, {{companyName}} auf Reimbear beizutreten',
    text: `Guten Tag,

{{inviterName}} lädt Sie ein, {{companyName}} auf Reimbear beizutreten. Das Unternehmen verwaltet dort seine Spesen.

Öffnen Sie diesen Link, um die Einladung anzunehmen:

{{link}}

Der Link ist 7 Tage gültig. Falls Sie diese Einladung nicht erwartet haben, können Sie diese E-Mail ignorieren.`,
  },
  'verify-email': {
    subject: 'Bestätigen Sie Ihre E-Mail-Adresse',
    text: `Guten Tag,

Ihre E-Mail-Adresse wurde für ein neues Reimbear-Konto angegeben. Öffnen Sie diesen Link, um zu bestätigen, dass die Adresse Ihnen gehört:

{{link}}

Der Link ist 24 Stunden gültig. Falls Sie kein Konto erstellt haben, können Sie diese E-Mail ignorieren: Ohne diese Bestätigung kann das Konto nicht verwendet werden.`,
  },
  'reset-password': {
    subject: 'Setzen Sie Ihr Reimbear-Passwort zurück',
    text: `Guten Tag,

Wir haben eine Anfrage erhalten, das Passwort Ihres Reimbear-Kontos zurückzusetzen. Öffnen Sie diesen Link, um ein neues Passwort zu wählen:

{{link}}

Der Link ist 1 Stunde gültig. Falls Sie das nicht angefordert haben, können Sie diese E-Mail ignorieren: Ihr Passwort bleibt unverändert.`,
  },
  'password-changed': {
    subject: 'Ihr Reimbear-Passwort wurde geändert',
    text: `Guten Tag,

Ihr Reimbear-Passwort wurde geändert. Aus Sicherheitsgründen wurden alle Sitzungen auf anderen Geräten als dem für die Änderung verwendeten beendet.

Wenn Sie das Passwort selbst geändert haben, müssen Sie nichts weiter tun. Andernfalls setzen Sie es bitte sofort über die Anmeldeseite zurück und informieren Sie die Administration Ihres Unternehmens.`,
  },
  'second-factor-changed': {
    subject: 'Ihr zweiter Faktor für Reimbear wurde geändert',
    text: `Guten Tag,

Ihr zweiter Faktor für Reimbear wurde eingerichtet oder zurückgesetzt, oder Ihre Wiederherstellungscodes wurden ersetzt. Falls der zweite Faktor zurückgesetzt wurde, werden Sie bei der nächsten Anmeldung aufgefordert, einen neuen einzurichten.

Wenn Sie diese Änderung selbst vorgenommen oder angefordert haben, müssen Sie nichts weiter tun. Andernfalls setzen Sie bitte sofort Ihr Passwort über die Anmeldeseite zurück und informieren Sie danach die Administration Ihres Unternehmens.`,
  },
  'sso-linked': {
    subject: 'Sie können sich jetzt über {{companyName}} anmelden',
    text: `Guten Tag,

Ihr Reimbear-Konto ist jetzt mit dem Single Sign-on von {{companyName}} verknüpft. Ab sofort können Sie sich mit Ihrem Arbeitskonto anmelden.

Falls diese Verknüpfung nicht auf eine Anmeldung von Ihnen zurückgeht, informieren Sie bitte sofort die Administration von {{companyName}}.`,
  },
  'sso-stopped': {
    subject: 'Sie brauchen ein Passwort für {{companyName}}',
    text: `Guten Tag,

{{companyName}} verwendet das Single Sign-on nicht mehr, mit dem Sie Reimbear geöffnet haben, und Ihr Konto hat noch kein Passwort. Alles, was Sie gespeichert haben, ist noch da.

Um ein Passwort zu wählen, öffnen Sie diese Seite und geben Sie Ihre E-Mail-Adresse ein. Sie erhalten einen Link:

{{link}}

Melden Sie sich danach mit Ihrem neuen Passwort an. Sie werden einmal aufgefordert, einen zweiten Faktor einzurichten, mit einer Authentifizierungs-App auf Ihrem Telefon.`,
  },
  'use-company-sign-in': {
    subject: 'Melden Sie sich über {{companyName}} bei Reimbear an',
    text: `Guten Tag,

Wir haben eine Anfrage nach einem neuen Passwort für Ihr Reimbear-Konto erhalten. Sie brauchen keines: Sie melden sich mit Ihrem Arbeitskonto an, über {{companyName}}.

Öffnen Sie die Anmeldeseite, geben Sie Ihre aktuelle geschäftliche E-Mail-Adresse ein und wählen Sie das Single Sign-on Ihres Unternehmens:

{{link}}

Falls das nicht funktioniert, wenden Sie sich an die Administration von {{companyName}}. Falls Sie das nicht angefordert haben, können Sie diese E-Mail ignorieren.`,
  },
  'alert-admin-added': {
    subject: 'Rolle „Administration“ bei {{companyName}} vergeben',
    text: `Guten Tag,

Eine weitere Person hat bei {{companyName}} auf Reimbear die Rolle „Administration“ erhalten. Sie kann jetzt Mitglieder, Rollen und Einstellungen verwalten.

Wenn diese Änderung geplant war, müssen Sie nichts weiter tun. Andernfalls sehen Sie bitte im Aktivitätsprotokoll nach, wer sie vorgenommen hat, und entziehen Sie der Person die Rolle „Administration“ in der Mitgliederliste.`,
  },
  'alert-admin-removed': {
    subject: 'Rolle „Administration“ bei {{companyName}} entzogen',
    text: `Guten Tag,

Eine Person hat bei {{companyName}} auf Reimbear die Rolle „Administration“ nicht mehr: Die Rolle wurde ihr entzogen, oder sie wurde aus dem Unternehmen entfernt.

Wenn diese Änderung geplant war, müssen Sie nichts weiter tun. Andernfalls lässt sich im Aktivitätsprotokoll nachsehen, wer sie vorgenommen hat. Falls Sie selbst keinen Zugriff mehr haben, wenden Sie sich bitte an die Administration.`,
  },
  'alert-sso-changed': {
    subject: 'Single-Sign-on-Einstellungen bei {{companyName}} geändert',
    text: `Guten Tag,

Single-Sign-on-Einstellungen oder Rechte für den Notfallzugang bei {{companyName}} auf Reimbear wurden geändert. Davon hängt ab, wer sich anmelden kann und wie.

Wenn diese Änderung geplant war, müssen Sie nichts weiter tun. Andernfalls sehen Sie bitte im Aktivitätsprotokoll nach, wer sie vorgenommen hat, und prüfen Sie umgehend die Einstellungen.`,
  },
  'alert-emergency-access': {
    subject: 'Notfallzugang bei {{companyName}} verwendet',
    text: `Guten Tag,

Jemand aus der Administration von {{companyName}} hat den Notfallzugang zu Reimbear verwendet: Die Anmeldung erfolgte mit Passwort und zweitem Faktor, obwohl das Unternehmen Single Sign-on vorschreibt. Diese Sitzung endet spätestens nach einer Stunde.

Wenn Sie den Grund kennen, müssen Sie nichts weiter tun. Andernfalls sehen Sie bitte im Aktivitätsprotokoll nach, um wen es sich handelt, und nehmen Sie umgehend Kontakt mit dieser Person auf.`,
  },
  'alert-repeated-failures': {
    subject: 'Wiederholt fehlgeschlagene Anmeldeversuche bei {{companyName}}',
    text: `Guten Tag,

Mehrere Versuche, sich beim Reimbear-Konto eines Mitglieds von {{companyName}} anzumelden, sind fehlgeschlagen.

Sehen Sie bitte im Aktivitätsprotokoll nach, um welches Konto es sich handelt, und fragen Sie die betreffende Person, ob die Versuche von ihr stammen. Falls nicht, sollte sie ihr Passwort sofort ändern: Möglicherweise ist es jemand anderem bekannt.`,
  },

  // The notices.
  'report-submitted': {
    subject: 'Eine Spesenabrechnung wartet auf Ihre Genehmigung',
    text: `Guten Tag,

{{ownerName}} hat die Spesenabrechnung „{{title}}“ über {{amount}} gesendet. Sie wartet auf Ihre Genehmigung.

{{link}}`,
  },
  'approval-waiting': {
    subject: 'Eine Spesenabrechnung wartet weiterhin auf Ihre Genehmigung',
    text: `Guten Tag,

Die Spesenabrechnung „{{title}}“ von {{ownerName}} über {{amount}} wartet seit drei Arbeitstagen auf Ihre Genehmigung.

{{link}}`,
  },
  'nobody-can-approve': {
    subject: 'Niemand kann eine Spesenabrechnung genehmigen',
    text: `Guten Tag,

{{ownerName}} hat eine Spesenabrechnung gesendet, die in Ihrem Unternehmen niemand genehmigen kann. Sie wartet, bis jemand dazu berechtigt ist.

Geben Sie einer anderen Person als {{ownerName}} das Recht, Spesenabrechnungen zu genehmigen:

{{link}}`,
  },
  'report-approved': {
    subject: 'Ihre Spesenabrechnung wurde genehmigt',
    text: `Guten Tag,

{{actorName}} hat Ihre Spesenabrechnung „{{title}}“ über {{amount}} genehmigt. Vor der Erstattung wird sie von der Buchhaltung geprüft.

{{link}}`,
  },
  'report-returned': {
    subject: 'Ihre Spesenabrechnung wurde an Sie zurückgegeben',
    text: `Guten Tag,

{{actorName}} hat Ihre Spesenabrechnung „{{title}}“ über {{amount}} an Sie zurückgegeben. Grund: „{{reason}}“.

Korrigieren Sie die Spesenabrechnung und senden Sie sie erneut:

{{link}}`,
  },
  'approved-report-returned': {
    subject: 'Etwas, das Sie genehmigt haben, wurde zurückgegeben',
    text: `Guten Tag,

{{actorName}} hat „{{title}}“ von {{ownerName}} über {{amount}} nach Ihrer Genehmigung an diese Person zurückgegeben. Grund: „{{reason}}“.

Sie müssen im Moment nichts tun. Nach der Korrektur und dem erneuten Senden ist wieder eine Genehmigung nötig.

{{link}}`,
  },
  'report-to-review': {
    subject: 'Eine Spesenabrechnung ist bereit zur Prüfung',
    text: `Guten Tag,

Die Spesenabrechnung „{{title}}“ von {{ownerName}} über {{amount}} wurde genehmigt. Sie können sie jetzt prüfen.

{{link}}`,
  },
  'report-corrected': {
    subject: 'Die Buchhaltung hat etwas in Ihrer Spesenabrechnung geändert',
    text: `Guten Tag,

Die Buchhaltung hat geändert, wie Ihre Spesenabrechnung „{{title}}“ über {{amount}} verbucht wird: eine Kategorie, ein Projekt oder die {{tax}}. Der Betrag bleibt gleich.

Sie müssen nichts tun. Öffnen Sie die Spesenabrechnung, um zu sehen, was geändert wurde und von wem:

{{link}}`,
  },
  'report-reversed': {
    subject: 'Ihre Spesenabrechnung wurde storniert',
    text: `Guten Tag,

{{actorName}} hat Ihre Spesenabrechnung „{{title}}“ über {{amount}} in der Buchhaltung storniert. Grund: „{{reason}}“.

Der Betrag wird von dem abgezogen, was das Unternehmen Ihnen schuldet. Falls Ihnen einzelne dieser Ausgaben noch erstattet werden müssen, erfassen Sie sie in einer neuen Spesenabrechnung.

{{link}}`,
  },
  'report-reimbursed': {
    subject: 'Ihre Spesen wurden erstattet',
    text: `Guten Tag,

Ihre Spesenabrechnung „{{title}}“ über {{amount}} wurde als erstattet markiert. Je nach Bank kann es einige Tage dauern, bis das Geld eintrifft.

{{link}}`,
  },
  ...deSingle,
  'expenses-submitted': {
    subject: '{{count}} Ausgaben warten auf Ihre Genehmigung',
    text: `Guten Tag,

{{actorName}} hat {{count}} Ausgaben gesendet. Sie warten auf Ihre Genehmigung.

{{link}}`,
  },
  'nobody-can-approve-expenses': {
    subject: 'Niemand kann {{count}} Ausgaben genehmigen',
    text: `Guten Tag,

{{actorName}} hat {{count}} Ausgaben gesendet, die in Ihrem Unternehmen niemand genehmigen kann. Sie warten, bis jemand dazu berechtigt ist.

Geben Sie einer anderen Person als {{actorName}} das Recht, Ausgaben zu genehmigen:

{{link}}`,
  },
  'reports-reimbursed': {
    subject: 'Ihre Spesen wurden erstattet',
    text: `Guten Tag,

Ihre Spesen wurden als erstattet markiert: {{titles}}. Nach Abzug stornierter Beträge ergeben sie zusammen {{amount}}. Je nach Bank kann es einige Tage dauern, bis das Geld eintrifft.

Auf Ihrem Kontoauszug können ihre Nummern stehen: {{numbers}}.

{{link}}`,
  },
  'reports-settled': {
    subject: 'Ihre Spesen wurden verrechnet',
    text: `Guten Tag,

Ihre Spesen ergeben nach Abzug der stornierten Beträge zusammen null: {{titles}}. Sie sind damit abgeschlossen. Es wird Ihnen kein Geld überwiesen.

{{link}}`,
  },
  'comment-added': {
    subject: 'Neuer Kommentar zu einer Spesenabrechnung',
    text: `Guten Tag,

{{actorName}} hat die Spesenabrechnung „{{title}}“ kommentiert. Um den Kommentar zu lesen, öffnen Sie die Spesenabrechnung:

{{link}}`,
  },
  'comment-added-on-expense': {
    subject: 'Neuer Kommentar zu einer Ausgabe',
    text: `Guten Tag,

{{actorName}} hat eine Ausgabe der Spesenabrechnung „{{title}}“ kommentiert. Um den Kommentar zu lesen, öffnen Sie die Spesenabrechnung. Er steht neben der Ausgabe:

{{link}}`,
  },
  'expense-waiting': {
    subject: 'Einige Ihrer Ausgaben sind in keiner Spesenabrechnung',
    text: `Guten Tag,

Mindestens eine Ihrer Ausgaben ist seit 30 Tagen in keiner Spesenabrechnung. Eine Ausgabe wird erst erstattet, wenn Sie sie gesendet haben, einzeln oder in einer Spesenabrechnung.

{{link}}`,
  },
  'bank-account-to-confirm': {
    subject: 'Ein Bankkonto wartet auf Bestätigung',
    text: `Guten Tag,

{{actorName}} hat ein Bankkonto erfasst. Es wird erst verwendet, wenn eine andere Person es bestätigt hat.

Fragen Sie diese Person vor der Bestätigung persönlich oder telefonisch, ob es stimmt.

{{link}}`,
  },
  'bank-account-entered': {
    subject: 'Ein Bankkonto wurde erfasst',
    text: `Guten Tag,

{{actorName}} hat in Reimbear ein neues Bankkonto erfasst. Es wird erst verwendet, wenn eine andere Person es bestätigt hat.

Wenn Sie damit gerechnet haben, müssen Sie nichts tun. Andernfalls informieren Sie bitte sofort die Administration Ihres Unternehmens.

Ihr eigenes Bankkonto sehen Sie hier:

{{link}}`,
  },
  'bank-account-changed': {
    subject: 'Ihr Bankkonto wurde geändert',
    text: `Guten Tag,

{{actorName}} hat Ihr neues Bankkonto bestätigt. Ihre Spesen werden ab jetzt auf dieses Konto erstattet.

Wenn Sie es nicht selbst erfasst haben, informieren Sie bitte sofort die Administration Ihres Unternehmens.

Ihr Bankkonto sehen Sie hier:

{{link}}`,
  },
  'bank-account-used-again': {
    subject: 'Ihr früheres Bankkonto wird wieder verwendet',
    text: `Guten Tag,

{{actorName}} hat angegeben, dass Ihr früheres Bankkonto noch stimmt, nachdem das neue abgelehnt wurde. Ihre Spesen werden ab jetzt auf dieses frühere Konto erstattet.

Wenn es nicht mehr Ihr Konto ist, erfassen Sie Ihr neues Konto erneut und informieren Sie bitte sofort die Buchhaltung.

Ihr Bankkonto sehen Sie hier:

{{link}}`,
  },
  'bank-account-refused': {
    subject: 'Ihr Bankkonto wurde abgelehnt',
    text: `Guten Tag,

{{actorName}} hat Ihr neues Bankkonto abgelehnt. Ihre Spesen werden nicht auf dieses Konto erstattet.

Fragen Sie diese Person nach dem Grund und erfassen Sie Ihr Bankkonto danach erneut. Wenn Sie es nicht selbst erfasst haben, informieren Sie bitte sofort die Administration Ihres Unternehmens.

Ihr Bankkonto können Sie hier erfassen:

{{link}}`,
  },
  'company-account-refused': {
    subject: 'Das Bankkonto Ihres Unternehmens wurde abgelehnt',
    text: `Guten Tag,

{{actorName}} hat das neue Bankkonto Ihres Unternehmens abgelehnt. Von diesem Konto gehen keine Zahlungen aus.

Fragen Sie diese Person nach dem Grund und erfassen Sie das Konto danach erneut. Wenn Sie es nicht selbst erfasst haben, informieren Sie bitte sofort die Administration Ihres Unternehmens.

Das Konto können Sie hier erfassen:

{{link}}`,
  },
  'batch-cancelled': {
    subject: 'Eine Zahlung wurde storniert',
    text: `Guten Tag,

{{actorName}} hat die Zahlung {{batchNumber}} storniert, nachdem ihre Datei heruntergeladen worden war. Grund: „{{reason}}“.

Stellen Sie sicher, dass niemand diese Datei an die Bank sendet: Die Spesenabrechnungen darin können jetzt mit einer anderen Datei bezahlt werden.

{{link}}`,
  },
  'approval-rules-changed': {
    subject: 'Die Genehmigungsregeln wurden geändert',
    text: `Guten Tag,

{{actorName}} hat die Regeln für die Genehmigung von Ausgaben geändert: den Betrag, ab dem eine zweite Genehmigung nötig ist, die Person, die sie erteilt, oder eine Regel, die Ausgaben blockiert.

Wenn diese Änderung geplant war, müssen Sie nichts tun. Andernfalls prüfen Sie bitte sofort die Einstellungen:

{{link}}`,
  },
  'mileage-rate-changed': {
    subject: 'Ein Kilometersatz wurde geändert',
    text: `Guten Tag,

{{actorName}} hat den eigenen Kilometersatz Ihres Unternehmens für ein Fahrzeug festgelegt, geändert oder entfernt. Dieser Satz bestimmt, wie viel für Fahrten mit einem solchen Fahrzeug erstattet wird.

Wenn diese Änderung geplant war, müssen Sie nichts tun. Andernfalls prüfen Sie bitte die Kilometersätze:

{{link}}`,
  },
  'reading-key-changed': {
    subject: 'Der Schlüssel zum Lesen der Belege wurde geändert',
    text: `Guten Tag,

{{actorName}} hat den Schlüssel festgelegt oder ersetzt, mit dem Reimbear Belege liest. Die Bilder der Belege werden an das Konto gesendet, zu dem dieser Schlüssel gehört.

Wenn diese Änderung geplant war, müssen Sie nichts tun. Andernfalls prüfen Sie bitte sofort den Schlüssel:

{{link}}`,
  },
  'reading-budget': {
    subject: 'Das Budget zum Lesen der Belege hat {{percent}}\u00a0% erreicht',
    text: `Guten Tag,

Ihr Unternehmen hat {{percent}}\u00a0% des Budgets dieses Monats zum Lesen der Belege verbraucht. Bei 100\u00a0% werden bis zum nächsten Monat keine Belege mehr gelesen, und alle erfassen ihre Ausgaben von Hand.

Das Budget können Sie in den Einstellungen ändern:

{{link}}`,
  },
  'reading-stopped': {
    subject: 'Belege werden nicht mehr gelesen',
    text: `Guten Tag,

Der Anbieter, der die Belege Ihres Unternehmens liest, lehnt den Schlüssel ab, oder das Guthaben ist aufgebraucht. Bis das behoben ist, erfassen alle ihre Ausgaben von Hand.

Prüfen Sie den Schlüssel in den Einstellungen:

{{link}}`,
  },
  'maps-key-changed': {
    subject: 'Der Schlüssel zum Messen der Strecken wurde geändert',
    text: `Guten Tag,

{{actorName}} hat den Schlüssel festgelegt oder ersetzt, mit dem Reimbear die Strecke von Fahrten misst. Die Adressen der Fahrten werden über das Konto gesucht, zu dem dieser Schlüssel gehört.

Wenn diese Änderung geplant war, müssen Sie nichts tun. Andernfalls prüfen Sie bitte sofort den Schlüssel:

{{link}}`,
  },
  'maps-stopped': {
    subject: 'Strecken werden nicht mehr gemessen',
    text: `Guten Tag,

Der Anbieter, der Adressen findet und die Strecke der Fahrten Ihres Unternehmens misst, lehnt den Schlüssel ab. Bis das behoben ist, erfassen alle die Strecke ihrer Fahrten von Hand.

Prüfen Sie den Schlüssel in den Einstellungen:

{{link}}`,
  },
}
