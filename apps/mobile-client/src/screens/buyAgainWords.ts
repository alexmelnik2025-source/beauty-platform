import type { Locale } from '../api';

/** The same products as in an earlier order, at today's price. */
export const buyAgainWords = {
  pl: { again: 'Kup ponownie', gone: 'Nie ma już w sprzedaży: {names}.' },
  en: { again: 'Buy again', gone: 'No longer on sale: {names}.' },
  uk: { again: 'Купити знову', gone: 'Більше не продається: {names}.' },
  ru: { again: 'Купить снова', gone: 'Больше не продаётся: {names}.' },
  tr: { again: 'Tekrar satın al', gone: 'Artık satışta değil: {names}.' },
  sq: { again: 'Bli përsëri', gone: 'Nuk shitet më: {names}.' },
  lt: { again: 'Pirkti vėl', gone: 'Nebeparduodama: {names}.' },
  de: { again: 'Erneut kaufen', gone: 'Nicht mehr erhältlich: {names}.' },
  fr: { again: 'Racheter', gone: 'Plus en vente\u00a0: {names}.' },
  es: { again: 'Comprar otra vez', gone: 'Ya no está a la venta: {names}.' },
  it: { again: 'Acquista di nuovo', gone: 'Non più in vendita: {names}.' },
  pt: { again: 'Comprar novamente', gone: 'Já não está à venda: {names}.' },
  lv: { again: 'Pirkt vēlreiz', gone: 'Vairs netiek pārdots: {names}.' },
  et: { again: 'Osta uuesti', gone: 'Pole enam müügil: {names}.' },
  cs: { again: 'Koupit znovu', gone: 'Už není v prodeji: {names}.' },
  sk: { again: 'Kúpiť znova', gone: 'Už nie je v predaji: {names}.' },
  nl: { again: 'Opnieuw kopen', gone: 'Niet meer te koop: {names}.' },
  ro: { again: 'Cumpără din nou', gone: 'Nu mai este la vânzare: {names}.' },
  bg: { again: 'Купете отново', gone: 'Вече не се продава: {names}.' },
  hr: { again: 'Kupi ponovno', gone: 'Više nije u prodaji: {names}.' },
  sl: { again: 'Kupi znova', gone: 'Ni več naprodaj: {names}.' },
  da: { again: 'Køb igen', gone: 'Sælges ikke længere: {names}.' },
  sv: { again: 'Köp igen', gone: 'Säljs inte längre: {names}.' },
  fi: { again: 'Osta uudelleen', gone: 'Ei enää myynnissä: {names}.' },
  el: { again: 'Αγορά ξανά', gone: 'Δεν πωλείται πλέον: {names}.' },
  hu: { again: 'Vásárlás újra', gone: 'Már nem kapható: {names}.' },
} satisfies Record<Locale, { again: string; gone: string }>;

/** The reminder about a product bought regularly; the client turns it off here. */
export const buyAgainReminderWords = {
  pl: {
    remind: 'Przypominaj, gdy minie Twoja zwykła przerwa między zakupami',
    hint: 'Od trzeciego zakupu tego samego produktu. Tylko jeśli zgadzasz się na wiadomości salonu; najwyżej jedna wiadomość reklamowa w 30 dni.',
  },
  en: {
    remind: 'Remind me when my usual time between purchases is over',
    hint: 'From the third purchase of the same product. Only if you agreed to messages from the salon; at most one marketing message in 30 days.',
  },
  uk: {
    remind: 'Нагадувати, коли мине моя звична перерва між покупками',
    hint: 'Від третьої покупки того самого товару. Лише за згодою на повідомлення салону; не більше одного рекламного повідомлення за 30 днів.',
  },
  ru: {
    remind: 'Напоминать, когда пройдёт мой обычный перерыв между покупками',
    hint: 'С третьей покупки одного и того же товара. Только с согласием на сообщения салона; не больше одного рекламного сообщения за 30 дней.',
  },
  tr: {
    remind: 'Satın almalarım arasındaki olağan süre dolunca hatırlat',
    hint: 'Aynı ürünün üçüncü alımından itibaren. Yalnızca salon mesajlarına izin verdiyseniz; 30 günde en fazla bir reklam mesajı.',
  },
  sq: {
    remind: 'Më kujto kur të kalojë koha ime e zakonshme mes blerjeve',
    hint: 'Nga blerja e tretë e të njëjtit produkt. Vetëm nëse keni pranuar mesazhet e sallonit; më së shumti një mesazh reklamues në 30 ditë.',
  },
  lt: {
    remind: 'Priminti, kai praeis mano įprastas laikas tarp pirkinių',
    hint: 'Nuo trečio tos pačios prekės pirkimo. Tik jei sutikote gauti salono žinutes; ne daugiau kaip viena reklaminė žinutė per 30 dienų.',
  },
  de: {
    remind: 'Erinnern, wenn mein üblicher Abstand zwischen den Käufen vorbei ist',
    hint: 'Ab dem dritten Kauf desselben Produkts. Nur wenn Sie Nachrichten des Salons zugestimmt haben; höchstens eine Werbenachricht in 30 Tagen.',
  },
  fr: {
    remind: 'Me rappeler quand mon intervalle habituel entre deux achats est passé',
    hint: 'Dès le troisième achat du même produit. Uniquement si vous avez accepté les messages du salon\u00a0; au plus un message publicitaire en 30 jours.',
  },
  es: {
    remind: 'Recordarme cuando pase mi intervalo habitual entre compras',
    hint: 'Desde la tercera compra del mismo producto. Solo si aceptó los mensajes del salón; como máximo un mensaje publicitario en 30 días.',
  },
  it: {
    remind: 'Ricordami quando passa il mio intervallo abituale tra gli acquisti',
    hint: 'Dal terzo acquisto dello stesso prodotto. Solo se ha accettato i messaggi del salone; al massimo un messaggio pubblicitario in 30 giorni.',
  },
  pt: {
    remind: 'Lembrar-me quando passar o meu intervalo habitual entre compras',
    hint: 'A partir da terceira compra do mesmo produto. Apenas se aceitou as mensagens do salão; no máximo uma mensagem publicitária em 30 dias.',
  },
  lv: {
    remind: 'Atgādināt, kad pagājis mans parastais laiks starp pirkumiem',
    hint: 'Sākot ar tās pašas preces trešo pirkumu. Tikai tad, ja piekritāt salona ziņām; ne vairāk kā viena reklāmas ziņa 30 dienās.',
  },
  et: {
    remind: 'Tuleta meelde, kui minu tavaline aeg ostude vahel on möödas',
    hint: 'Alates sama toote kolmandast ostust. Ainult siis, kui olete nõustunud salongi sõnumitega; kõige rohkem üks reklaamsõnum 30 päeva jooksul.',
  },
  cs: {
    remind: 'Připomenout, až uplyne moje obvyklá doba mezi nákupy',
    hint: 'Od třetího nákupu stejného produktu. Pouze pokud souhlasíte se zprávami salonu; nejvýše jedna reklamní zpráva za 30 dní.',
  },
  sk: {
    remind: 'Pripomenúť, keď uplynie môj zvyčajný čas medzi nákupmi',
    hint: 'Od tretieho nákupu toho istého produktu. Iba ak súhlasíte so správami salónu; najviac jedna reklamná správa za 30 dní.',
  },
  nl: {
    remind: 'Herinner me als mijn gebruikelijke tijd tussen aankopen voorbij is',
    hint: 'Vanaf de derde aankoop van hetzelfde product. Alleen als je berichten van de salon hebt toegestaan; hoogstens één reclamebericht in 30 dagen.',
  },
  ro: {
    remind: 'Amintește-mi când trece intervalul meu obișnuit între cumpărături',
    hint: 'De la a treia cumpărare a aceluiași produs. Doar dacă ați acceptat mesajele salonului; cel mult un mesaj publicitar în 30 de zile.',
  },
  bg: {
    remind: 'Напомни ми, когато мине обичайното ми време между покупките',
    hint: 'От третата покупка на същия продукт. Само ако сте съгласни със съобщенията на салона; най-много едно рекламно съобщение за 30 дни.',
  },
  hr: {
    remind: 'Podsjeti me kad prođe moj uobičajeni razmak između kupnji',
    hint: 'Od treće kupnje istog proizvoda. Samo ako ste pristali na poruke salona; najviše jedna reklamna poruka u 30 dana.',
  },
  sl: {
    remind: 'Opomni me, ko mine moj običajni čas med nakupi',
    hint: 'Od tretjega nakupa istega izdelka. Samo če ste soglašali s sporočili salona; največ eno oglasno sporočilo v 30 dneh.',
  },
  da: {
    remind: 'Mind mig om det, når min sædvanlige tid mellem køb er gået',
    hint: 'Fra det tredje køb af samme produkt. Kun hvis du har sagt ja til beskeder fra salonen; højst én reklamebesked på 30 dage.',
  },
  sv: {
    remind: 'Påminn mig när min vanliga tid mellan köpen har gått',
    hint: 'Från det tredje köpet av samma produkt. Bara om du har godkänt meddelanden från salongen; högst ett reklammeddelande på 30 dagar.',
  },
  fi: {
    remind: 'Muistuta, kun tavallinen aika ostojeni välillä on kulunut',
    hint: 'Saman tuotteen kolmannesta ostosta alkaen. Vain jos olet sallinut salongin viestit; enintään yksi mainosviesti 30 päivässä.',
  },
  el: {
    remind: 'Υπενθύμιση όταν περάσει ο συνηθισμένος χρόνος ανάμεσα στις αγορές μου',
    hint: 'Από την τρίτη αγορά του ίδιου προϊόντος. Μόνο αν έχετε συμφωνήσει με τα μηνύματα του σαλονιού· το πολύ ένα διαφημιστικό μήνυμα σε 30 ημέρες.',
  },
  hu: {
    remind: 'Emlékeztessen, ha letelt a vásárlásaim közötti szokásos idő',
    hint: 'Ugyanannak a terméknek a harmadik vásárlásától. Csak ha hozzájárult a szalon üzeneteihez; 30 naponta legfeljebb egy reklámüzenet.',
  },
} satisfies Record<Locale, { remind: string; hint: string }>;
