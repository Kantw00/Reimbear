import type { Templates } from './en.ts'
import { itSingle } from './single/it.ts'

export const it: Templates = {
  invitation: {
    subject: 'Invito a unirsi a {{companyName}} su Reimbear',
    text: `Buongiorno,

{{inviterName}} La invita a unirsi a {{companyName}} su Reimbear, dove l’azienda gestisce le proprie note spese.

Per accettare, apra questo link:

{{link}}

Il link è valido per 7 giorni. Se non aspettava questo invito, può ignorare questa e-mail.`,
  },
  'verify-email': {
    subject: 'Confermi il Suo indirizzo e-mail',
    text: `Buongiorno,

È stato creato un account Reimbear con questo indirizzo e-mail. Per confermare che l’indirizzo è Suo, apra questo link:

{{link}}

Il link è valido per 24 ore. Se non ha creato un account, può ignorare questa e-mail: senza questa conferma l’account non può essere utilizzato.`,
  },
  'reset-password': {
    subject: 'Reimposti la Sua password di Reimbear',
    text: `Buongiorno,

Abbiamo ricevuto una richiesta di reimpostazione della password del Suo account Reimbear. Per scegliere una nuova password, apra questo link:

{{link}}

Il link è valido per 1 ora. Se la richiesta non proviene da Lei, può ignorare questa e-mail: la Sua password resta invariata.`,
  },
  'password-changed': {
    subject: 'La Sua password di Reimbear è stata modificata',
    text: `Buongiorno,

La password del Suo account Reimbear è stata modificata. Per motivi di sicurezza, sono state chiuse tutte le sessioni aperte su dispositivi diversi da quello usato per la modifica.

Se ha effettuato Lei questa modifica, non deve fare nulla. In caso contrario, reimposti subito la password dalla pagina di accesso e avvisi un amministratore della Sua azienda.`,
  },
  'second-factor-changed': {
    subject: 'Il Suo secondo fattore di Reimbear è stato modificato',
    text: `Buongiorno,

Il secondo fattore del Suo account Reimbear è stato configurato o reimpostato, oppure i Suoi codici di recupero sono stati sostituiti. Se il secondo fattore è stato reimpostato, al prossimo accesso dovrà configurarne uno nuovo.

Se ha effettuato o richiesto Lei questa modifica, non deve fare altro. In caso contrario, reimposti subito la password dalla pagina di accesso, poi avvisi un amministratore della Sua azienda.`,
  },
  'sso-linked': {
    subject: 'Ora può accedere tramite {{companyName}}',
    text: `Buongiorno,

Il Suo account Reimbear è ora collegato al Single Sign-On di {{companyName}}. D’ora in poi può accedere con il Suo account di lavoro.

Se questo collegamento non deriva da un Suo accesso, avvisi subito un amministratore di {{companyName}}.`,
  },
  'sso-stopped': {
    subject: 'Le serve una password per aprire {{companyName}}',
    text: `Buongiorno,

{{companyName}} non usa più il Single Sign-On con cui Lei apriva Reimbear, e il Suo account non ha ancora una password. Tutto ciò che ha salvato è ancora lì.

Per scegliere una password, apra questa pagina e inserisca il Suo indirizzo e-mail. Riceverà un link:

{{link}}

Poi acceda con la nuova password. Le sarà chiesto una sola volta di configurare un secondo fattore, con un’app di autenticazione sul Suo telefono.`,
  },
  'use-company-sign-in': {
    subject: 'Acceda a Reimbear tramite {{companyName}}',
    text: `Buongiorno,

Abbiamo ricevuto una richiesta di nuova password per il Suo account Reimbear. Non ne ha bisogno: Lei accede con il Suo account di lavoro, tramite {{companyName}}.

Apra la pagina di accesso, inserisca il Suo attuale indirizzo e-mail di lavoro e scelga il Single Sign-On della Sua azienda:

{{link}}

Se non funziona, contatti un amministratore di {{companyName}}. Se la richiesta non proviene da Lei, può ignorare questa e-mail.`,
  },
  'alert-admin-added': {
    subject: 'Nuovo amministratore presso {{companyName}}',
    text: `Buongiorno,

Una persona ha ricevuto il ruolo di amministratore presso {{companyName}} su Reimbear. Ora può gestire i membri, i ruoli e le impostazioni.

Se la modifica era prevista, non deve fare nulla. In caso contrario, controlli nel registro delle attività chi l’ha effettuata e revochi il ruolo nell’elenco dei membri.`,
  },
  'alert-admin-removed': {
    subject: 'Ruolo di amministratore revocato presso {{companyName}}',
    text: `Buongiorno,

Una persona non è più amministratore presso {{companyName}} su Reimbear: ha perso questo ruolo o è stata rimossa dall’azienda.

Se la modifica era prevista, non deve fare nulla. In caso contrario, gli amministratori possono vedere nel registro delle attività chi l’ha effettuata. Se è Lei a non avere più accesso, si rivolga a uno di loro.`,
  },
  'alert-sso-changed': {
    subject: 'Impostazioni di Single Sign-On modificate presso {{companyName}}',
    text: `Buongiorno,

Le impostazioni di Single Sign-On o il diritto all’accesso di emergenza sono stati modificati presso {{companyName}} su Reimbear. Determinano chi può accedere e in che modo.

Se la modifica era prevista, non deve fare nulla. In caso contrario, controlli nel registro delle attività chi l’ha effettuata e verifichi subito le impostazioni.`,
  },
  'alert-emergency-access': {
    subject: 'Accesso di emergenza utilizzato presso {{companyName}}',
    text: `Buongiorno,

Un amministratore di {{companyName}} ha utilizzato l’accesso di emergenza a Reimbear: si è autenticato con password e secondo fattore, sebbene l’azienda imponga il Single Sign-On. Questa sessione scade al più tardi dopo un’ora.

Se ne conosce il motivo, non deve fare nulla. In caso contrario, controlli nel registro delle attività di chi si tratta e contatti subito questa persona.`,
  },
  'alert-repeated-failures': {
    subject: 'Ripetuti tentativi di accesso non riusciti presso {{companyName}}',
    text: `Buongiorno,

Diversi tentativi di accesso all’account Reimbear di un membro di {{companyName}} non sono riusciti.

Controlli nel registro delle attività di quale account si tratta e chieda alla persona interessata se i tentativi sono suoi. In caso contrario, questa persona deve cambiare subito la password: qualcun altro potrebbe conoscerla.`,
  },

  // The notices.
  'report-submitted': {
    subject: 'Una nota spese attende la Sua approvazione',
    text: `Buongiorno,

{{ownerName}} ha inviato la nota spese «{{title}}» di {{amount}}. Attende la Sua approvazione.

{{link}}`,
  },
  'approval-waiting': {
    subject: 'Una nota spese attende ancora la Sua approvazione',
    text: `Buongiorno,

La nota spese «{{title}}» di {{ownerName}}, per un importo di {{amount}}, attende la Sua approvazione da tre giorni lavorativi.

{{link}}`,
  },
  'nobody-can-approve': {
    subject: 'Nessuno può approvare una nota spese',
    text: `Buongiorno,

{{ownerName}} ha inviato una nota spese che nessuno nella Sua azienda può approvare. Resta in attesa finché qualcuno non potrà farlo.

Assegni il diritto di approvare le note spese a una persona diversa da {{ownerName}}:

{{link}}`,
  },
  'report-approved': {
    subject: 'La Sua nota spese è stata approvata',
    text: `Buongiorno,

{{actorName}} ha approvato la Sua nota spese «{{title}}» di {{amount}}. La contabilità la verifica prima del rimborso.

{{link}}`,
  },
  'report-returned': {
    subject: 'La Sua nota spese Le è stata restituita',
    text: `Buongiorno,

{{actorName}} Le ha restituito la nota spese «{{title}}» di {{amount}}. Motivo: «{{reason}}».

Corregga la nota spese, poi la invii di nuovo:

{{link}}`,
  },
  'approved-report-returned': {
    subject: 'Qualcosa che Lei ha approvato è stato restituito',
    text: `Buongiorno,

{{actorName}} ha restituito «{{title}}» di {{ownerName}}, di {{amount}}, a questa persona, dopo la Sua approvazione. Motivo: «{{reason}}».

Per ora non deve fare nulla. Dopo la correzione e un nuovo invio, servirà una nuova approvazione.

{{link}}`,
  },
  'report-to-review': {
    subject: 'Una nota spese è pronta per la verifica',
    text: `Buongiorno,

La nota spese «{{title}}» di {{ownerName}}, per un importo di {{amount}}, è stata approvata. Ora può verificarla.

{{link}}`,
  },
  'report-corrected': {
    subject: 'La contabilità ha modificato qualcosa nella Sua nota spese',
    text: `Buongiorno,

La contabilità ha modificato il modo in cui è registrata la Sua nota spese «{{title}}», per un importo di {{amount}}: una categoria, un progetto o l’{{tax}}. L’importo resta lo stesso.

Non deve fare nulla. Apra la nota spese per vedere che cosa è stato modificato, e da chi:

{{link}}`,
  },
  'report-reversed': {
    subject: 'La Sua nota spese è stata stornata',
    text: `Buongiorno,

{{actorName}} ha stornato nella contabilità la Sua nota spese «{{title}}» di {{amount}}. Motivo: «{{reason}}».

L’importo viene dedotto da quanto l’azienda Le deve. Se alcune di queste spese devono ancora esserLe rimborsate, le inserisca di nuovo in una nuova nota spese.

{{link}}`,
  },
  'report-reimbursed': {
    subject: 'Le Sue spese sono state rimborsate',
    text: `Buongiorno,

La Sua nota spese «{{title}}» di {{amount}} è stata contrassegnata come rimborsata. A seconda della banca, il denaro può impiegare alcuni giorni ad arrivare.

{{link}}`,
  },
  ...itSingle,
  'expenses-submitted': {
    subject: '{{count}} spese attendono la Sua approvazione',
    text: `Buongiorno,

{{actorName}} ha inviato {{count}} spese. Attendono la Sua approvazione.

{{link}}`,
  },
  'nobody-can-approve-expenses': {
    subject: 'Nessuno può approvare {{count}} spese',
    text: `Buongiorno,

{{actorName}} ha inviato {{count}} spese che nessuno nella Sua azienda può approvare. Restano in attesa finché qualcuno non potrà farlo.

Assegni il diritto di approvare le spese a una persona diversa da {{actorName}}:

{{link}}`,
  },
  'reports-reimbursed': {
    subject: 'Le Sue spese sono state rimborsate',
    text: `Buongiorno,

Le Sue spese sono state contrassegnate come rimborsate: {{titles}}. Il totale è di {{amount}}, al netto di quanto è stato stornato. A seconda della banca, il denaro può impiegare alcuni giorni ad arrivare.

Il Suo estratto conto può riportare i loro numeri: {{numbers}}.

{{link}}`,
  },
  'reports-settled': {
    subject: 'Le Sue spese sono state saldate',
    text: `Buongiorno,

Il totale delle Sue spese è pari a zero, al netto di quanto è stato stornato: {{titles}}. Le spese sono saldate. Non Le viene versato alcun importo.

{{link}}`,
  },
  'comment-added': {
    subject: 'Nuovo commento a una nota spese',
    text: `Buongiorno,

{{actorName}} ha commentato la nota spese «{{title}}». Per leggere il commento, apra la nota spese:

{{link}}`,
  },
  'comment-added-on-expense': {
    subject: 'Nuovo commento a una spesa',
    text: `Buongiorno,

{{actorName}} ha commentato una spesa della nota spese «{{title}}». Per leggere il commento, apra la nota spese. Si trova accanto alla spesa:

{{link}}`,
  },
  'expense-waiting': {
    subject: 'Alcune Sue spese non sono in nessuna nota spese',
    text: `Buongiorno,

Almeno una delle Sue spese non è in nessuna nota spese da 30 giorni. Una spesa viene rimborsata solo dopo che Lei l’ha inviata, da sola o in una nota spese.

{{link}}`,
  },
  'bank-account-to-confirm': {
    subject: 'Un conto bancario attende conferma',
    text: `Buongiorno,

{{actorName}} ha inserito un conto bancario. Non viene utilizzato finché un’altra persona non lo conferma.

Prima di confermarlo, chieda a questa persona, a voce o per telefono, se è corretto.

{{link}}`,
  },
  'bank-account-entered': {
    subject: 'È stato inserito un conto bancario',
    text: `Buongiorno,

{{actorName}} ha inserito un nuovo conto bancario in Reimbear. Non viene utilizzato finché un’altra persona non lo conferma.

Se se lo aspettava, non deve fare nulla. In caso contrario, avvisi subito un amministratore della Sua azienda.

Può vedere il Suo conto bancario qui:

{{link}}`,
  },
  'bank-account-changed': {
    subject: 'Il Suo conto bancario è stato modificato',
    text: `Buongiorno,

{{actorName}} ha confermato il Suo nuovo conto bancario. D’ora in poi le Sue spese vengono rimborsate su questo conto.

Se non l’ha inserito Lei, avvisi subito un amministratore della Sua azienda.

Può vedere il Suo conto bancario qui:

{{link}}`,
  },
  'bank-account-used-again': {
    subject: 'Il Suo conto bancario precedente viene usato di nuovo',
    text: `Buongiorno,

{{actorName}} ha indicato che il Suo conto bancario precedente è ancora corretto, dopo il rifiuto di quello nuovo. D’ora in poi le Sue spese vengono rimborsate su questo conto precedente.

Se non è più il Suo, inserisca di nuovo il conto nuovo e avvisi subito la contabilità.

Può vedere il Suo conto bancario qui:

{{link}}`,
  },
  'bank-account-refused': {
    subject: 'Il Suo conto bancario è stato rifiutato',
    text: `Buongiorno,

{{actorName}} ha rifiutato il Suo nuovo conto bancario. Le Sue spese non vengono rimborsate su questo conto.

Chieda il motivo a questa persona, poi inserisca di nuovo il Suo conto bancario. Se non l’ha inserito Lei, avvisi subito un amministratore della Sua azienda.

Può inserire il Suo conto bancario qui:

{{link}}`,
  },
  'company-account-refused': {
    subject: 'Il conto bancario della Sua azienda è stato rifiutato',
    text: `Buongiorno,

{{actorName}} ha rifiutato il nuovo conto bancario della Sua azienda. Da questo conto non parte alcun pagamento.

Chieda il motivo a questa persona, poi inserisca di nuovo il conto. Se non l’ha inserito Lei, avvisi subito un amministratore della Sua azienda.

Può inserire il conto qui:

{{link}}`,
  },
  'batch-cancelled': {
    subject: 'Un pagamento è stato annullato',
    text: `Buongiorno,

{{actorName}} ha annullato il pagamento {{batchNumber}} dopo che il suo file era stato scaricato. Motivo: «{{reason}}».

Si assicuri che nessuno invii questo file alla banca: le note spese che contiene possono ora essere pagate con un altro file.

{{link}}`,
  },
  'approval-rules-changed': {
    subject: 'Le regole di approvazione sono state modificate',
    text: `Buongiorno,

{{actorName}} ha modificato le regole di approvazione delle spese: l’importo oltre il quale serve una seconda approvazione, chi la dà o una regola che blocca le spese.

Se la modifica era prevista, non deve fare nulla. In caso contrario, controlli subito le impostazioni:

{{link}}`,
  },
  'mileage-rate-changed': {
    subject: 'Un’indennità chilometrica è stata modificata',
    text: `Buongiorno,

{{actorName}} ha definito, modificato o eliminato l’indennità chilometrica propria della Sua azienda per un veicolo. Determina quanto viene rimborsato per i viaggi con un veicolo di questo tipo.

Se la modifica era prevista, non deve fare nulla. In caso contrario, controlli le indennità chilometriche:

{{link}}`,
  },
  'reading-key-changed': {
    subject: 'La chiave per la lettura dei giustificativi è stata modificata',
    text: `Buongiorno,

{{actorName}} ha impostato o sostituito la chiave che Reimbear usa per leggere i giustificativi. Le immagini dei giustificativi vengono inviate all’account a cui appartiene questa chiave.

Se la modifica era prevista, non deve fare nulla. In caso contrario, controlli subito la chiave:

{{link}}`,
  },
  'reading-budget': {
    subject: 'Il budget per la lettura dei giustificativi ha raggiunto il {{percent}}%',
    text: `Buongiorno,

La Sua azienda ha usato il {{percent}}% del budget di questo mese per la lettura dei giustificativi. Al 100%, i giustificativi non vengono più letti fino al mese successivo e ognuno inserisce le proprie spese a mano.

Può modificare il budget nelle impostazioni:

{{link}}`,
  },
  'reading-stopped': {
    subject: 'I giustificativi non vengono più letti',
    text: `Buongiorno,

Il fornitore che legge i giustificativi della Sua azienda rifiuta la chiave, oppure il credito è esaurito. Finché il problema non è risolto, ognuno inserisce le proprie spese a mano.

Controlli la chiave nelle impostazioni:

{{link}}`,
  },
  'maps-key-changed': {
    subject: 'La chiave per misurare le distanze è stata modificata',
    text: `Buongiorno,

{{actorName}} ha impostato o sostituito la chiave che Reimbear usa per misurare la distanza dei viaggi. Gli indirizzi dei viaggi vengono cercati con l’account a cui appartiene questa chiave.

Se la modifica era prevista, non deve fare nulla. In caso contrario, controlli subito la chiave:

{{link}}`,
  },
  'maps-stopped': {
    subject: 'Le distanze non vengono più misurate',
    text: `Buongiorno,

Il fornitore che trova gli indirizzi e misura la distanza dei viaggi della Sua azienda rifiuta la chiave. Finché il problema non è risolto, ognuno inserisce la distanza dei propri viaggi a mano.

Controlli la chiave nelle impostazioni:

{{link}}`,
  },
}
