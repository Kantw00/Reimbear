import type { SingleTemplates } from './en.ts'

export const itSingle: SingleTemplates = {
  'report-submitted-single': {
    subject: 'Una spesa attende la Sua approvazione',
    text: `Buongiorno,

{{ownerName}} ha inviato la spesa «{{title}}» di {{amount}}. Attende la Sua approvazione.

{{link}}`,
  },
  'approval-waiting-single': {
    subject: 'Una spesa attende ancora la Sua approvazione',
    text: `Buongiorno,

La spesa «{{title}}» di {{ownerName}}, per un importo di {{amount}}, attende la Sua approvazione da tre giorni lavorativi.

{{link}}`,
  },
  'nobody-can-approve-single': {
    subject: 'Nessuno può approvare una spesa',
    text: `Buongiorno,

{{ownerName}} ha inviato una spesa che nessuno nella Sua azienda può approvare. Resta in attesa finché qualcuno non potrà farlo.

Assegni il diritto di approvare le spese a una persona diversa da {{ownerName}}:

{{link}}`,
  },
  'report-approved-single': {
    subject: 'La Sua spesa è stata approvata',
    text: `Buongiorno,

{{actorName}} ha approvato la Sua spesa «{{title}}» di {{amount}}. La contabilità la verifica prima del rimborso.

{{link}}`,
  },
  'report-returned-single': {
    subject: 'La Sua spesa Le è stata restituita',
    text: `Buongiorno,

{{actorName}} Le ha restituito la spesa «{{title}}» di {{amount}}. Motivo: «{{reason}}».

Corregga la spesa, poi la invii di nuovo:

{{link}}`,
  },
  'report-to-review-single': {
    subject: 'Una spesa è pronta per la verifica',
    text: `Buongiorno,

La spesa «{{title}}» di {{ownerName}}, per un importo di {{amount}}, è stata approvata. Ora può verificarla.

{{link}}`,
  },
  'report-corrected-single': {
    subject: 'La contabilità ha modificato qualcosa nella Sua spesa',
    text: `Buongiorno,

La contabilità ha modificato il modo in cui è registrata la Sua spesa «{{title}}», per un importo di {{amount}}: la categoria, il progetto o l’{{tax}}. L’importo resta lo stesso.

Non deve fare nulla. Apra la spesa per vedere che cosa è stato modificato, e da chi:

{{link}}`,
  },
  'report-reversed-single': {
    subject: 'La Sua spesa è stata stornata',
    text: `Buongiorno,

{{actorName}} ha stornato nella contabilità la Sua spesa «{{title}}» di {{amount}}. Motivo: «{{reason}}».

L’importo viene dedotto da quanto l’azienda Le deve. Se questa spesa deve ancora esserLe rimborsata, la inserisca di nuovo.

{{link}}`,
  },
  'report-reimbursed-single': {
    subject: 'La Sua spesa è stata rimborsata',
    text: `Buongiorno,

La Sua spesa «{{title}}» di {{amount}} è stata contrassegnata come rimborsata. A seconda della banca, il denaro può impiegare alcuni giorni ad arrivare.

{{link}}`,
  },
  'comment-added-single': {
    subject: 'Nuovo commento a una spesa',
    text: `Buongiorno,

{{actorName}} ha commentato la spesa «{{title}}». Per leggere il commento, apra la spesa:

{{link}}`,
  },
}
