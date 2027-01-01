import type { Locale } from './api';

/** "Refer a friend" in the client app: the card in "My bonuses". */
export const referralWords = {
  pl: {
    title: 'Poleć znajomego',
    terms:
      'Znajomy dostanie −{percent} na pierwszą wizytę.\nTy — {amount} w bonusach po tej wizycie.',
    termsWithoutPercent:
      'Znajomy dostanie rabat na pierwszą wizytę.\nTy — {amount} w bonusach po tej wizycie.',
    shareWithoutPercent:
      '{salon}: z moim kodem {code} dostaniesz rabat na pierwszą wizytę. Umów się online: {url}',
    yourCode: 'Twój kod',
    share: 'Udostępnij',
    copy: 'Kopiuj',
    copied: 'Kod skopiowany.',
    textCopied: 'Tekst z kodem skopiowany.',
    failed: 'Nie udało się. Przepisz kod: {code}',
    shareText:
      '{salon}: z moim kodem {code} dostaniesz −{percent} na pierwszą wizytę. Umów się online: {url}',
    friends: 'Kto przyszedł z mojego kodu',
    friend: 'Znajomy',
    visited: 'wizyta {date}',
    booked: 'wizyta umówiona na {date}',
    waiting: 'czekamy na wizytę',
  },
  en: {
    title: 'Refer a friend',
    terms:
      'Your friend gets −{percent} on the first visit.\nYou get {amount} in bonuses after that visit.',
    termsWithoutPercent:
      'Your friend gets a discount on the first visit.\nYou get {amount} in bonuses after that visit.',
    shareWithoutPercent:
      '{salon}: use my code {code} for a discount on your first visit. Book online: {url}',
    yourCode: 'Your code',
    share: 'Share',
    copy: 'Copy',
    copied: 'Code copied.',
    textCopied: 'The text with the code is copied.',
    failed: 'That did not work. Copy the code by hand: {code}',
    shareText:
      '{salon}: with my code {code} you get −{percent} on your first visit. Book online: {url}',
    friends: 'Who came with my code',
    friend: 'A friend',
    visited: 'visit on {date}',
    booked: 'visit booked for {date}',
    waiting: 'waiting for the visit',
  },
  uk: {
    title: 'Приведи друга',
    terms: 'Друг отримає −{percent} на перший візит.\nВи — {amount} бонусами після цього візиту.',
    termsWithoutPercent:
      'Друг отримає знижку на перший візит.\nВи — {amount} бонусами після цього візиту.',
    shareWithoutPercent:
      '{salon}: з моїм кодом {code} ви отримаєте знижку на перший візит. Запис онлайн: {url}',
    yourCode: 'Ваш код',
    share: 'Поділитися',
    copy: 'Копіювати',
    copied: 'Код скопійовано.',
    textCopied: 'Текст із кодом скопійовано.',
    failed: 'Не вдалося. Перепишіть код: {code}',
    shareText:
      '{salon}: з моїм кодом {code} ви отримаєте −{percent} на перший візит. Запис онлайн: {url}',
    friends: 'Хто прийшов за моїм кодом',
    friend: 'Друг',
    visited: 'візит {date}',
    booked: 'запис на {date}',
    waiting: 'чекаємо візиту',
  },
  ru: {
    title: 'Приведи друга',
    terms: 'Друг получит −{percent} на первый визит.\nВы — {amount} бонусами после этого визита.',
    termsWithoutPercent:
      'Друг получит скидку на первый визит.\nВы — {amount} бонусами после этого визита.',
    shareWithoutPercent:
      '{salon}: с моим кодом {code} вы получите скидку на первый визит. Запись онлайн: {url}',
    yourCode: 'Ваш код',
    share: 'Поделиться',
    copy: 'Копировать',
    copied: 'Код скопирован.',
    textCopied: 'Текст с кодом скопирован.',
    failed: 'Не получилось. Перепишите код: {code}',
    shareText:
      '{salon}: с моим кодом {code} вы получите −{percent} на первый визит. Запись онлайн: {url}',
    friends: 'Кто пришёл по моему коду',
    friend: 'Друг',
    visited: 'визит {date}',
    booked: 'запись на {date}',
    waiting: 'ждём визита',
  },
  tr: {
    title: 'Arkadaşını getir',
    terms:
      'Arkadaşınız ilk ziyarette −{percent} indirim alır.\nSiz bu ziyaretten sonra {amount} bonus kazanırsınız.',
    termsWithoutPercent:
      'Arkadaşınız ilk ziyarette indirim alır.\nSiz bu ziyaretten sonra {amount} bonus kazanırsınız.',
    shareWithoutPercent:
      '{salon}: {code} kodumla ilk ziyaretinizde indirim alırsınız. Online randevu: {url}',
    yourCode: 'Kodunuz',
    share: 'Paylaş',
    copy: 'Kopyala',
    copied: 'Kod kopyalandı.',
    textCopied: 'Kodun bulunduğu metin kopyalandı.',
    failed: 'Olmadı. Kodu elle yazın: {code}',
    shareText:
      '{salon}: {code} kodumla ilk ziyaretinizde −{percent} indirim alırsınız. Online randevu: {url}',
    friends: 'Kodumla gelenler',
    friend: 'Arkadaş',
    visited: 'ziyaret: {date}',
    booked: 'randevu: {date}',
    waiting: 'ziyaret bekleniyor',
  },
  sq: {
    title: 'Sill një mik',
    terms:
      'Miku juaj merr −{percent} në vizitën e parë.\nJu merrni {amount} bonus pas kësaj vizite.',
    termsWithoutPercent:
      'Miku juaj merr zbritje në vizitën e parë.\nJu merrni {amount} bonus pas kësaj vizite.',
    shareWithoutPercent:
      '{salon}: me kodin tim {code} merrni zbritje në vizitën e parë. Rezervoni online: {url}',
    yourCode: 'Kodi juaj',
    share: 'Ndaj',
    copy: 'Kopjo',
    copied: 'Kodi u kopjua.',
    textCopied: 'Teksti me kodin u kopjua.',
    failed: 'Nuk u arrit. Shkruajeni kodin me dorë: {code}',
    shareText:
      '{salon}: me kodin tim {code} merrni −{percent} në vizitën e parë. Rezervoni online: {url}',
    friends: 'Kush erdhi me kodin tim',
    friend: 'Mik',
    visited: 'vizita më {date}',
    booked: 'vizitë e rezervuar për {date}',
    waiting: 'presim vizitën',
  },
  lt: {
    title: 'Pakvieskite draugą',
    terms: 'Draugas gaus −{percent} pirmam vizitui.\nJūs gausite {amount} bonusais po šio vizito.',
    termsWithoutPercent:
      'Draugas gaus nuolaidą pirmam vizitui.\nJūs gausite {amount} bonusais po šio vizito.',
    shareWithoutPercent:
      '{salon}: su mano kodu {code} gausite nuolaidą pirmam vizitui. Rezervuokite internetu: {url}',
    yourCode: 'Jūsų kodas',
    share: 'Dalytis',
    copy: 'Kopijuoti',
    copied: 'Kodas nukopijuotas.',
    textCopied: 'Tekstas su kodu nukopijuotas.',
    failed: 'Nepavyko. Nusirašykite kodą: {code}',
    shareText:
      '{salon}: su mano kodu {code} gausite −{percent} pirmam vizitui. Rezervuokite internetu: {url}',
    friends: 'Kas atėjo su mano kodu',
    friend: 'Draugas',
    visited: 'vizitas {date}',
    booked: 'vizitas rezervuotas {date}',
    waiting: 'laukiame vizito',
  },
  de: {
    title: 'Freunde einladen',
    terms:
      'Ihr Freund erhält −{percent} auf den ersten Termin.\nSie erhalten danach {amount} als Bonus.',
    termsWithoutPercent:
      'Ihr Freund erhält Rabatt auf den ersten Termin.\nSie erhalten danach {amount} als Bonus.',
    shareWithoutPercent:
      '{salon}: Mit meinem Code {code} gibt es Rabatt auf den ersten Termin. Online buchen: {url}',
    yourCode: 'Ihr Code',
    share: 'Teilen',
    copy: 'Kopieren',
    copied: 'Code kopiert.',
    textCopied: 'Text mit dem Code kopiert.',
    failed: 'Das hat nicht geklappt. Notieren Sie den Code: {code}',
    shareText:
      '{salon}: Mit meinem Code {code} gibt es −{percent} auf den ersten Termin. Online buchen: {url}',
    friends: 'Wer mit meinem Code kam',
    friend: 'Freund/in',
    visited: 'Termin am {date}',
    booked: 'Termin gebucht für {date}',
    waiting: 'wir warten auf den Termin',
  },
  fr: {
    title: 'Inviter un ami',
    terms:
      'Votre ami profite de −{percent} sur son premier rendez-vous.\nVous recevez ensuite {amount} en bonus.',
    termsWithoutPercent:
      'Votre ami profite d’une remise sur son premier rendez-vous.\nVous recevez ensuite {amount} en bonus.',
    shareWithoutPercent:
      '{salon} : avec mon code {code}, vous avez une remise sur le premier rendez-vous. Réservez en ligne : {url}',
    yourCode: 'Votre code',
    share: 'Partager',
    copy: 'Copier',
    copied: 'Code copié.',
    textCopied: 'Texte avec le code copié.',
    failed: 'Échec. Notez le code : {code}',
    shareText:
      '{salon} : avec mon code {code}, vous avez −{percent} sur le premier rendez-vous. Réservez en ligne : {url}',
    friends: 'Venus avec mon code',
    friend: 'Un ami',
    visited: 'rendez-vous le {date}',
    booked: 'rendez-vous prévu le {date}',
    waiting: 'en attente du rendez-vous',
  },
  es: {
    title: 'Recomiende a un amigo',
    terms:
      'Su amigo tendrá −{percent} en la primera cita.\nUsted recibirá {amount} en bonus después de esa cita.',
    termsWithoutPercent:
      'Su amigo tendrá un descuento en la primera cita.\nUsted recibirá {amount} en bonus después de esa cita.',
    shareWithoutPercent:
      '{salon}: con mi código {code} hay descuento en la primera cita. Reserva en línea: {url}',
    yourCode: 'Su código',
    share: 'Compartir',
    copy: 'Copiar',
    copied: 'Código copiado.',
    textCopied: 'Texto con el código copiado.',
    failed: 'No ha funcionado. Anote el código: {code}',
    shareText:
      '{salon}: con mi código {code} hay −{percent} en la primera cita. Reserva en línea: {url}',
    friends: 'Quién vino con mi código',
    friend: 'Amigo/a',
    visited: 'cita el {date}',
    booked: 'cita reservada para el {date}',
    waiting: 'esperando la cita',
  },
  it: {
    title: 'Invita un amico',
    terms:
      'Il Suo amico avrà −{percent} sul primo appuntamento.\nLei riceverà {amount} in bonus dopo quell’appuntamento.',
    termsWithoutPercent:
      'Il Suo amico avrà uno sconto sul primo appuntamento.\nLei riceverà {amount} in bonus dopo quell’appuntamento.',
    shareWithoutPercent:
      '{salon}: con il mio codice {code} c’è uno sconto sul primo appuntamento. Prenota online: {url}',
    yourCode: 'Il Suo codice',
    share: 'Condividi',
    copy: 'Copia',
    copied: 'Codice copiato.',
    textCopied: 'Testo con il codice copiato.',
    failed: 'Non riuscito. Annoti il codice: {code}',
    shareText:
      '{salon}: con il mio codice {code} c’è −{percent} sul primo appuntamento. Prenota online: {url}',
    friends: 'Chi è venuto con il mio codice',
    friend: 'Amico/a',
    visited: 'appuntamento il {date}',
    booked: 'appuntamento fissato per il {date}',
    waiting: 'in attesa dell’appuntamento',
  },
  pt: {
    title: 'Convidar um amigo',
    terms:
      'O seu amigo tem −{percent} na primeira marcação.\nDepois dela, recebe {amount} em bónus.',
    termsWithoutPercent:
      'O seu amigo tem desconto na primeira marcação.\nDepois dela, recebe {amount} em bónus.',
    shareWithoutPercent:
      '{salon}: com o meu código {code} há desconto na primeira marcação. Marcação online: {url}',
    yourCode: 'O seu código',
    share: 'Partilhar',
    copy: 'Copiar',
    copied: 'Código copiado.',
    textCopied: 'Texto com o código copiado.',
    failed: 'Não resultou. Anote o código: {code}',
    shareText:
      '{salon}: com o meu código {code} há −{percent} na primeira marcação. Marcação online: {url}',
    friends: 'Quem veio com o meu código',
    friend: 'Amigo/a',
    visited: 'marcação de {date}',
    booked: 'marcação feita para {date}',
    waiting: 'à espera da marcação',
  },
  lv: {
    title: 'Iesakiet draugam',
    terms: 'Draugs saņems −{percent} pirmajai vizītei.\nJūs – {amount} bonusos pēc šīs vizītes.',
    termsWithoutPercent:
      'Draugs saņems atlaidi pirmajai vizītei.\nJūs – {amount} bonusos pēc šīs vizītes.',
    shareWithoutPercent:
      '{salon}: ar manu kodu {code} saņemsi atlaidi pirmajai vizītei. Rezervē tiešsaistē: {url}',
    yourCode: 'Jūsu kods',
    share: 'Kopīgot',
    copy: 'Kopēt',
    copied: 'Kods nokopēts.',
    textCopied: 'Teksts ar kodu nokopēts.',
    failed: 'Neizdevās. Pārrakstiet kodu: {code}',
    shareText:
      '{salon}: ar manu kodu {code} saņemsi −{percent} pirmajai vizītei. Rezervē tiešsaistē: {url}',
    friends: 'Kas atnāca ar manu kodu',
    friend: 'Draugs',
    visited: 'vizīte: {date}',
    booked: 'vizīte rezervēta: {date}',
    waiting: 'gaidām vizīti',
  },
  et: {
    title: 'Soovita sõbrale',
    terms:
      'Sõber saab esimeselt visiidilt −{percent}.\nTeie saate pärast seda visiiti {amount} boonustena.',
    termsWithoutPercent:
      'Sõber saab esimesele visiidile soodustuse.\nTeie saate pärast seda visiiti {amount} boonustena.',
    shareWithoutPercent:
      '{salon}: minu koodiga {code} saad esimesele visiidile soodustuse. Broneeri veebis: {url}',
    yourCode: 'Teie kood',
    share: 'Jaga',
    copy: 'Kopeeri',
    copied: 'Kood on kopeeritud.',
    textCopied: 'Koodiga tekst on kopeeritud.',
    failed: 'See ei õnnestunud. Kirjutage kood üles: {code}',
    shareText:
      '{salon}: minu koodiga {code} saad esimeselt visiidilt −{percent}. Broneeri veebis: {url}',
    friends: 'Kes tuli minu koodiga',
    friend: 'Sõber',
    visited: 'visiit {date}',
    booked: 'visiit broneeritud: {date}',
    waiting: 'ootame visiiti',
  },
  cs: {
    title: 'Pozvat známé',
    terms:
      'Váš známý dostane −{percent} na první návštěvu.\nVy — {amount} v bonusech po této návštěvě.',
    termsWithoutPercent:
      'Váš známý dostane slevu na první návštěvu.\nVy — {amount} v bonusech po této návštěvě.',
    shareWithoutPercent:
      '{salon}: s mým kódem {code} máš slevu na první návštěvu. Rezervuj si online: {url}',
    yourCode: 'Váš kód',
    share: 'Sdílet',
    copy: 'Kopírovat',
    copied: 'Kód je zkopírovaný.',
    textCopied: 'Text s kódem je zkopírovaný.',
    failed: 'Nepodařilo se. Opište si kód: {code}',
    shareText:
      '{salon}: s mým kódem {code} máš −{percent} na první návštěvu. Rezervuj si online: {url}',
    friends: 'Kdo přišel s mým kódem',
    friend: 'Známý',
    visited: 'návštěva {date}',
    booked: 'návštěva rezervovaná na {date}',
    waiting: 'čekáme na návštěvu',
  },
  sk: {
    title: 'Odporučte priateľovi',
    terms:
      'Priateľ dostane −{percent} na prvú návštevu.\nVy po tejto návšteve dostanete {amount} v bonusoch.',
    termsWithoutPercent:
      'Priateľ dostane zľavu na prvú návštevu.\nVy po tejto návšteve dostanete {amount} v bonusoch.',
    shareWithoutPercent:
      '{salon}: s mojím kódom {code} dostanete zľavu na prvú návštevu. Rezervácia online: {url}',
    yourCode: 'Váš kód',
    share: 'Zdieľať',
    copy: 'Kopírovať',
    copied: 'Kód je skopírovaný.',
    textCopied: 'Text s kódom je skopírovaný.',
    failed: 'Nepodarilo sa. Odpíšte si kód: {code}',
    shareText:
      '{salon}: s mojím kódom {code} dostanete −{percent} na prvú návštevu. Rezervácia online: {url}',
    friends: 'Kto prišiel s mojím kódom',
    friend: 'Priateľ',
    visited: 'návšteva {date}',
    booked: 'návšteva rezervovaná na {date}',
    waiting: 'čakáme na návštevu',
  },
  nl: {
    title: 'Vrienden uitnodigen',
    terms:
      'Je vriend krijgt −{percent} op de eerste afspraak.\nJij krijgt na die afspraak {amount} bonus.',
    termsWithoutPercent:
      'Je vriend krijgt korting op de eerste afspraak.\nJij krijgt na die afspraak {amount} bonus.',
    shareWithoutPercent:
      '{salon}: met mijn code {code} krijg je korting op je eerste afspraak. Boek online: {url}',
    yourCode: 'Jouw code',
    share: 'Delen',
    copy: 'Kopiëren',
    copied: 'Code gekopieerd.',
    textCopied: 'Tekst met de code gekopieerd.',
    failed: 'Dat is niet gelukt. Neem de code over: {code}',
    shareText:
      '{salon}: met mijn code {code} krijg je −{percent} op je eerste afspraak. Boek online: {url}',
    friends: 'Wie met mijn code kwam',
    friend: 'Vriend(in)',
    visited: 'afspraak op {date}',
    booked: 'afspraak geboekt voor {date}',
    waiting: 'we wachten op de afspraak',
  },
  ro: {
    title: 'Recomandă unui prieten',
    terms:
      'Prietenul primește −{percent} la prima programare.\nDvs. primiți {amount} în bonusuri după aceasta.',
    termsWithoutPercent:
      'Prietenul primește o reducere la prima programare.\nDvs. primiți {amount} în bonusuri după aceasta.',
    shareWithoutPercent:
      '{salon}: cu codul meu {code} primești o reducere la prima programare. Programează-te online: {url}',
    yourCode: 'Codul dvs.',
    share: 'Distribuie',
    copy: 'Copiază',
    copied: 'Cod copiat.',
    textCopied: 'Textul cu codul a fost copiat.',
    failed: 'Nu a reușit. Notați codul: {code}',
    shareText:
      '{salon}: cu codul meu {code} primești −{percent} la prima programare. Programează-te online: {url}',
    friends: 'Cine a venit cu codul meu',
    friend: 'Prieten',
    visited: 'a venit pe {date}',
    booked: 'programare pe {date}',
    waiting: 'așteptăm programarea',
  },
  bg: {
    title: 'Поканете приятел',
    terms:
      'Приятелят Ви ще получи −{percent} за първото посещение.\nВие — {amount} в бонуси след това посещение.',
    termsWithoutPercent:
      'Приятелят Ви ще получи отстъпка за първото посещение.\nВие — {amount} в бонуси след това посещение.',
    shareWithoutPercent:
      '{salon}: с моя код {code} има отстъпка за първото посещение. Запазване на час онлайн: {url}',
    yourCode: 'Вашият код',
    share: 'Споделяне',
    copy: 'Копиране',
    copied: 'Кодът е копиран.',
    textCopied: 'Текстът с кода е копиран.',
    failed: 'Не се получи. Препишете кода: {code}',
    shareText:
      '{salon}: с моя код {code} има −{percent} за първото посещение. Запазване на час онлайн: {url}',
    friends: 'Кой е дошъл с моя код',
    friend: 'Приятел',
    visited: 'посещение на {date}',
    booked: 'запазен час на {date}',
    waiting: 'очакваме посещението',
  },
  hr: {
    title: 'Preporuči prijatelju',
    terms:
      'Prijatelj dobiva −{percent} na prvi termin.\nVi dobivate {amount} u bonusima nakon tog termina.',
    termsWithoutPercent:
      'Prijatelj dobiva popust na prvi termin.\nVi dobivate {amount} u bonusima nakon tog termina.',
    shareWithoutPercent:
      '{salon}: uz moj kod {code} dobivaš popust na prvi termin. Rezerviraj online: {url}',
    yourCode: 'Vaš kod',
    share: 'Podijeli',
    copy: 'Kopiraj',
    copied: 'Kod je kopiran.',
    textCopied: 'Tekst s kodom je kopiran.',
    failed: 'Nije uspjelo. Prepišite kod: {code}',
    shareText:
      '{salon}: uz moj kod {code} dobivaš −{percent} na prvi termin. Rezerviraj online: {url}',
    friends: 'Tko je došao s mojim kodom',
    friend: 'Prijatelj',
    visited: 'termin {date}',
    booked: 'termin rezerviran za {date}',
    waiting: 'čekamo termin',
  },
  sl: {
    title: 'Priporoči prijatelju',
    terms: 'Prijatelj dobi −{percent} za prvi termin.\nVi po tem terminu dobite bonuse: {amount}.',
    termsWithoutPercent:
      'Prijatelj dobi popust za prvi termin.\nVi po tem terminu dobite bonuse: {amount}.',
    shareWithoutPercent:
      '{salon}: z mojo kodo {code} dobiš popust za prvi termin. Rezerviraj prek spleta: {url}',
    yourCode: 'Vaša koda',
    share: 'Deli',
    copy: 'Kopiraj',
    copied: 'Koda je kopirana.',
    textCopied: 'Besedilo s kodo je kopirano.',
    failed: 'Ni uspelo. Prepišite kodo: {code}',
    shareText:
      '{salon}: z mojo kodo {code} dobiš −{percent} za prvi termin. Rezerviraj prek spleta: {url}',
    friends: 'Kdo je prišel z mojo kodo',
    friend: 'Prijatelj',
    visited: 'termin: {date}',
    booked: 'termin rezerviran: {date}',
    waiting: 'čakamo na termin',
  },
  da: {
    title: 'Anbefal til en ven',
    terms: 'Din ven får −{percent} på første besøg.\nDu får {amount} i bonus efter besøget.',
    termsWithoutPercent:
      'Din ven får rabat på første besøg.\nDu får {amount} i bonus efter besøget.',
    shareWithoutPercent:
      '{salon}: med min kode {code} får du rabat på dit første besøg. Book online: {url}',
    yourCode: 'Din kode',
    share: 'Del',
    copy: 'Kopiér',
    copied: 'Koden er kopieret.',
    textCopied: 'Teksten med koden er kopieret.',
    failed: 'Det lykkedes ikke. Skriv koden af: {code}',
    shareText:
      '{salon}: med min kode {code} får du −{percent} på dit første besøg. Book online: {url}',
    friends: 'Hvem er kommet med min kode',
    friend: 'En ven',
    visited: 'besøg {date}',
    booked: 'tid booket til {date}',
    waiting: 'venter på besøget',
  },
  sv: {
    title: 'Tipsa en vän',
    terms: 'Din vän får −{percent} på första besöket.\nDu får {amount} i bonus efter det besöket.',
    termsWithoutPercent:
      'Din vän får rabatt på första besöket.\nDu får {amount} i bonus efter det besöket.',
    shareWithoutPercent:
      '{salon}: med min kod {code} får du rabatt på första besöket. Boka online: {url}',
    yourCode: 'Din kod',
    share: 'Dela',
    copy: 'Kopiera',
    copied: 'Koden är kopierad.',
    textCopied: 'Texten med koden är kopierad.',
    failed: 'Det gick inte. Skriv av koden: {code}',
    shareText:
      '{salon}: med min kod {code} får du −{percent} på första besöket. Boka online: {url}',
    friends: 'Vilka har kommit med min kod',
    friend: 'En vän',
    visited: 'besök {date}',
    booked: 'bokad tid {date}',
    waiting: 'vi väntar på besöket',
  },
  fi: {
    title: 'Suosittele ystävälle',
    terms:
      'Ystäväsi saa −{percent} ensimmäisestä käynnistä.\nSinä saat käynnin jälkeen {amount} bonuksina.',
    termsWithoutPercent:
      'Ystäväsi saa alennuksen ensimmäisestä käynnistä.\nSinä saat käynnin jälkeen {amount} bonuksina.',
    shareWithoutPercent:
      '{salon}: koodillani {code} saat alennuksen ensimmäisestä käynnistä. Varaa aika netissä: {url}',
    yourCode: 'Koodisi',
    share: 'Jaa',
    copy: 'Kopioi',
    copied: 'Koodi kopioitu.',
    textCopied: 'Teksti ja koodi kopioitu.',
    failed: 'Ei onnistunut. Kirjoita koodi muistiin: {code}',
    shareText:
      '{salon}: koodillani {code} saat −{percent} ensimmäisestä käynnistä. Varaa aika netissä: {url}',
    friends: 'Ketkä tulivat koodillani',
    friend: 'Ystävä',
    visited: 'käynti {date}',
    booked: 'aika varattu: {date}',
    waiting: 'odotamme käyntiä',
  },
  el: {
    title: 'Προτείνετε σε φίλο',
    terms:
      'Ο φίλος σας κερδίζει −{percent} στο πρώτο ραντεβού.\nΕσείς — {amount} σε μπόνους μετά από αυτό το ραντεβού.',
    termsWithoutPercent:
      'Ο φίλος σας κερδίζει έκπτωση στο πρώτο ραντεβού.\nΕσείς — {amount} σε μπόνους μετά από αυτό το ραντεβού.',
    shareWithoutPercent:
      '{salon}: με τον κωδικό μου {code} κερδίζεις έκπτωση στο πρώτο ραντεβού. Κλείσε online: {url}',
    yourCode: 'Ο κωδικός σας',
    share: 'Κοινοποίηση',
    copy: 'Αντιγραφή',
    copied: 'Ο κωδικός αντιγράφηκε.',
    textCopied: 'Το κείμενο με τον κωδικό αντιγράφηκε.',
    failed: 'Δεν πέτυχε. Σημειώστε τον κωδικό: {code}',
    shareText:
      '{salon}: με τον κωδικό μου {code} κερδίζεις −{percent} στο πρώτο ραντεβού. Κλείσε online: {url}',
    friends: 'Ποιοι ήρθαν με τον κωδικό μου',
    friend: 'Φίλος',
    visited: 'ραντεβού: {date}',
    booked: 'κλεισμένο ραντεβού: {date}',
    waiting: 'περιμένουμε το ραντεβού',
  },
  hu: {
    title: 'Ajánlja ismerősének',
    terms:
      'Ismerőse −{percent} kedvezményt kap az első látogatásra.\nÖn {amount} bónuszt kap a látogatás után.',
    termsWithoutPercent:
      'Ismerőse kedvezményt kap az első látogatásra.\nÖn {amount} bónuszt kap a látogatás után.',
    shareWithoutPercent:
      '{salon}: a kódommal ({code}) kedvezményt kapsz az első látogatásra. Foglalj online: {url}',
    yourCode: 'Az Ön kódja',
    share: 'Megosztás',
    copy: 'Másolás',
    copied: 'A kódot kimásoltuk.',
    textCopied: 'A kódot tartalmazó szöveget kimásoltuk.',
    failed: 'Nem sikerült. Írja le a kódot: {code}',
    shareText:
      '{salon}: a kódommal ({code}) −{percent} kedvezményt kapsz az első látogatásra. Foglalj online: {url}',
    friends: 'Ki jött az én kódommal',
    friend: 'Ismerős',
    visited: 'látogatás: {date}',
    booked: 'lefoglalt időpont: {date}',
    waiting: 'várjuk a látogatást',
  },
} satisfies Record<Locale, Record<string, string>>;
