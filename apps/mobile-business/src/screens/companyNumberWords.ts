import type { Locale } from '../api';

/** Company numbers outside Poland (owner 01.01.2027): VAT number in the EU, EIN in the USA. */
export const companyNumberWords: Record<
  Locale,
  {
    vat: string;
    register: string;
    ein: string;
    einHint: string;
    badVat: string;
    badRegister: string;
    badEin: string;
    hintVat: string;
    hintEin: string;
  }
> = {
  pl: {
    vat: 'Numer VAT UE (jeśli jest)',
    register: 'Numer w rejestrze firm (jeśli jest)',
    ein: 'EIN (jeśli jest)',
    einHint:
      'Numer identyfikacyjny pracodawcy w USA, jeśli go masz. Nie wpisuj numeru Social Security.',
    badVat: 'Numer zaczyna się od {prefix}, dalej 2–12 liter lub cyfr.',
    badRegister: 'Najwyżej 30 znaków.',
    badEin: 'EIN ma 9 cyfr, np. 12-3456789.',
    hintVat: 'Nazwa, adres, numer VAT',
    hintEin: 'Nazwa, adres, EIN',
  },
  en: {
    vat: 'VAT number (if any)',
    register: 'Company register number (if any)',
    ein: 'EIN (if any)',
    einHint:
      "Employer Identification Number, if you have one. Don't enter your Social Security number.",
    badVat: 'The number starts with {prefix}, then 2–12 letters or digits.',
    badRegister: 'Up to 30 characters.',
    badEin: 'An EIN has 9 digits, e.g. 12-3456789.',
    hintVat: 'Name, address, VAT number',
    hintEin: 'Name, address, EIN',
  },
  uk: {
    vat: 'Номер ПДВ (якщо є)',
    register: 'Номер у реєстрі компаній (якщо є)',
    ein: 'EIN (якщо є)',
    einHint:
      'Ідентифікаційний номер роботодавця у США, якщо він у вас є. Не вводьте номер Social Security.',
    badVat: 'Номер починається з {prefix}, далі 2–12 літер або цифр.',
    badRegister: 'Не більше 30 символів.',
    badEin: 'В EIN 9 цифр, наприклад 12-3456789.',
    hintVat: 'Назва, адреса, номер ПДВ',
    hintEin: 'Назва, адреса, EIN',
  },
  ru: {
    vat: 'Номер НДС / VAT (если есть)',
    register: 'Номер в реестре компаний (если есть)',
    ein: 'EIN (если есть)',
    einHint:
      'Идентификационный номер работодателя в США, если он у вас есть. Не вводите номер Social Security.',
    badVat: 'Номер начинается с {prefix}, дальше 2–12 букв или цифр.',
    badRegister: 'Не больше 30 символов.',
    badEin: 'В EIN 9 цифр, например 12-3456789.',
    hintVat: 'Название, адрес, номер VAT',
    hintEin: 'Название, адрес, EIN',
  },
  lt: {
    vat: 'PVM mokėtojo kodas (jei yra)',
    register: 'Įmonės kodas (jei yra)',
    ein: 'EIN (jei yra)',
    einHint:
      'JAV darbdavio identifikacinis numeris, jei jį turite. Neįrašykite Social Security numerio.',
    badVat: 'Kodas prasideda {prefix}, toliau 2–12 raidžių ar skaitmenų.',
    badRegister: 'Ne daugiau kaip 30 ženklų.',
    badEin: 'EIN sudaro 9 skaitmenys, pvz., 12-3456789.',
    hintVat: 'Pavadinimas, adresas, PVM kodas',
    hintEin: 'Pavadinimas, adresas, EIN',
  },
  de: {
    vat: 'USt-IdNr. (falls vorhanden)',
    register: 'Handelsregisternummer (falls vorhanden)',
    ein: 'EIN (falls vorhanden)',
    einHint:
      'US-Arbeitgebernummer (Employer Identification Number), falls Sie eine haben. Geben Sie nicht Ihre Social Security Number ein.',
    badVat: 'Die Nummer beginnt mit {prefix}, danach 2–12 Buchstaben oder Ziffern.',
    badRegister: 'Höchstens 30 Zeichen.',
    badEin: 'Die EIN hat 9 Ziffern, z. B. 12-3456789.',
    hintVat: 'Name, Adresse, USt-IdNr.',
    hintEin: 'Name, Adresse, EIN',
  },
  fr: {
    vat: 'N° de TVA (le cas échéant)',
    register: 'N° d’immatriculation de l’entreprise (le cas échéant)',
    ein: 'EIN (le cas échéant)',
    einHint:
      'Numéro d’employeur américain (Employer Identification Number), si vous en avez un. N’indiquez pas votre numéro de Social Security.',
    badVat: 'Le numéro commence par {prefix}, suivi de 2 à 12 lettres ou chiffres.',
    badRegister: '30 caractères maximum.',
    badEin: 'L’EIN comporte 9 chiffres, p. ex. 12-3456789.',
    hintVat: 'Nom, adresse, n° de TVA',
    hintEin: 'Nom, adresse, EIN',
  },
  es: {
    vat: 'NIF-IVA (si lo hay)',
    register: 'N.º de registro de la empresa (si lo hay)',
    ein: 'EIN (si lo hay)',
    einHint:
      'Número de identificación del empleador en EE. UU., si lo tiene. No escriba su número de Seguro Social.',
    badVat: 'El número empieza por {prefix} y sigue con 2–12 letras o cifras.',
    badRegister: 'Máximo 30 caracteres.',
    badEin: 'El EIN tiene 9 cifras, p. ej. 12-3456789.',
    hintVat: 'Nombre, dirección, NIF-IVA',
    hintEin: 'Nombre, dirección, EIN',
  },
  it: {
    vat: 'P. IVA (se presente)',
    register: 'Numero di iscrizione al registro imprese (se presente)',
    ein: 'EIN (se presente)',
    einHint:
      'Numero identificativo del datore di lavoro negli USA, se ne ha uno. Non inserisca il numero di Social Security.',
    badVat: 'Il numero inizia con {prefix}, poi 2–12 lettere o cifre.',
    badRegister: 'Massimo 30 caratteri.',
    badEin: 'L’EIN ha 9 cifre, ad es. 12-3456789.',
    hintVat: 'Nome, indirizzo, P. IVA',
    hintEin: 'Nome, indirizzo, EIN',
  },
  pt: {
    vat: 'N.º de IVA (se existir)',
    register: 'N.º de registo comercial (se existir)',
    ein: 'EIN (se existir)',
    einHint:
      'Número de identificação do empregador nos EUA, se tiver um. Não introduza o número de Social Security.',
    badVat: 'O número começa por {prefix}, seguido de 2–12 letras ou dígitos.',
    badRegister: 'No máximo 30 caracteres.',
    badEin: 'O EIN tem 9 dígitos, p. ex. 12-3456789.',
    hintVat: 'Nome, morada, n.º de IVA',
    hintEin: 'Nome, morada, EIN',
  },
  lv: {
    vat: 'PVN numurs (ja ir)',
    register: 'Uzņēmuma reģistrācijas numurs (ja ir)',
    ein: 'EIN (ja ir)',
    einHint:
      'ASV darba devēja identifikācijas numurs, ja jums tāds ir. Neievadiet Social Security numuru.',
    badVat: 'Numurs sākas ar {prefix}, tālāk 2–12 burti vai cipari.',
    badRegister: 'Ne vairāk kā 30 rakstzīmes.',
    badEin: 'EIN ir 9 cipari, piem., 12-3456789.',
    hintVat: 'Nosaukums, adrese, PVN numurs',
    hintEin: 'Nosaukums, adrese, EIN',
  },
  et: {
    vat: 'KMKR number (kui on)',
    register: 'Äriregistri kood (kui on)',
    ein: 'EIN (kui on)',
    einHint:
      'USA tööandja tunnusnumber, kui see on olemas. Ärge sisestage Social Security numbrit.',
    badVat: 'Number algab tähtedega {prefix}, järgneb 2–12 tähte või numbrit.',
    badRegister: 'Kuni 30 märki.',
    badEin: 'EIN on 9-kohaline, nt 12-3456789.',
    hintVat: 'Nimi, aadress, KMKR number',
    hintEin: 'Nimi, aadress, EIN',
  },
  cs: {
    vat: 'DIČ (pokud existuje)',
    register: 'IČO (pokud existuje)',
    ein: 'EIN (pokud existuje)',
    einHint:
      'Identifikační číslo zaměstnavatele v USA, pokud ho máte. Nezadávejte číslo Social Security.',
    badVat: 'Číslo začíná {prefix}, pak 2–12 písmen nebo číslic.',
    badRegister: 'Nejvýše 30 znaků.',
    badEin: 'EIN má 9 číslic, např. 12-3456789.',
    hintVat: 'Název, adresa, DIČ',
    hintEin: 'Název, adresa, EIN',
  },
  sk: {
    vat: 'IČ DPH (ak existuje)',
    register: 'IČO (ak existuje)',
    ein: 'EIN (ak existuje)',
    einHint:
      'Identifikačné číslo zamestnávateľa v USA, ak ho máte. Nezadávajte číslo Social Security.',
    badVat: 'Číslo sa začína {prefix}, potom 2–12 písmen alebo číslic.',
    badRegister: 'Najviac 30 znakov.',
    badEin: 'EIN má 9 číslic, napr. 12-3456789.',
    hintVat: 'Názov, adresa, IČ DPH',
    hintEin: 'Názov, adresa, EIN',
  },
  nl: {
    vat: 'Btw-id (indien aanwezig)',
    register: 'KvK-/ondernemingsnummer (indien aanwezig)',
    ein: 'EIN (indien aanwezig)',
    einHint:
      'Amerikaans werkgeversnummer (Employer Identification Number), indien aanwezig. Vul geen Social Security-nummer in.',
    badVat: 'Het nummer begint met {prefix}, daarna 2–12 letters of cijfers.',
    badRegister: 'Maximaal 30 tekens.',
    badEin: 'Een EIN heeft 9 cijfers, bijv. 12-3456789.',
    hintVat: 'Naam, adres, btw-id',
    hintEin: 'Naam, adres, EIN',
  },
  ro: {
    vat: 'Cod TVA (dacă există)',
    register: 'Nr. registrul comerțului (dacă există)',
    ein: 'EIN (dacă există)',
    einHint:
      'Numărul de identificare al angajatorului din SUA, dacă aveți unul. Nu introduceți numărul Social Security.',
    badVat: 'Numărul începe cu {prefix}, apoi 2–12 litere sau cifre.',
    badRegister: 'Cel mult 30 de caractere.',
    badEin: 'EIN are 9 cifre, de ex. 12-3456789.',
    hintVat: 'Nume, adresă, cod TVA',
    hintEin: 'Nume, adresă, EIN',
  },
  bg: {
    vat: 'ДДС номер (ако има)',
    register: 'ЕИК / номер в търговския регистър (ако има)',
    ein: 'EIN (ако има)',
    einHint:
      'Идентификационен номер на работодател в САЩ, ако имате такъв. Не въвеждайте номер Social Security.',
    badVat: 'Номерът започва с {prefix}, следват 2–12 букви или цифри.',
    badRegister: 'Най-много 30 знака.',
    badEin: 'EIN има 9 цифри, напр. 12-3456789.',
    hintVat: 'Име, адрес, ДДС номер',
    hintEin: 'Име, адрес, EIN',
  },
  hr: {
    vat: 'PDV ID broj (ako postoji)',
    register: 'Broj u sudskom registru (ako postoji)',
    ein: 'EIN (ako postoji)',
    einHint:
      'Identifikacijski broj poslodavca u SAD-u, ako ga imate. Ne unosite broj Social Security.',
    badVat: 'Broj počinje s {prefix}, zatim 2–12 slova ili znamenki.',
    badRegister: 'Najviše 30 znakova.',
    badEin: 'EIN ima 9 znamenki, npr. 12-3456789.',
    hintVat: 'Naziv, adresa, PDV ID broj',
    hintEin: 'Naziv, adresa, EIN',
  },
  sl: {
    vat: 'ID za DDV (če obstaja)',
    register: 'Matična številka podjetja (če obstaja)',
    ein: 'EIN (če obstaja)',
    einHint:
      'Identifikacijska številka delodajalca v ZDA, če jo imate. Ne vnašajte številke Social Security.',
    badVat: 'Številka se začne z {prefix}, sledi 2–12 črk ali številk.',
    badRegister: 'Največ 30 znakov.',
    badEin: 'EIN ima 9 številk, npr. 12-3456789.',
    hintVat: 'Ime, naslov, ID za DDV',
    hintEin: 'Ime, naslov, EIN',
  },
  da: {
    vat: 'Momsnummer (hvis det findes)',
    register: 'CVR-/virksomhedsnummer (hvis det findes)',
    ein: 'EIN (hvis det findes)',
    einHint:
      'Amerikansk arbejdsgivernummer (Employer Identification Number), hvis du har et. Skriv ikke dit Social Security-nummer.',
    badVat: 'Nummeret starter med {prefix}, derefter 2–12 bogstaver eller cifre.',
    badRegister: 'Højst 30 tegn.',
    badEin: 'Et EIN har 9 cifre, f.eks. 12-3456789.',
    hintVat: 'Navn, adresse, momsnummer',
    hintEin: 'Navn, adresse, EIN',
  },
  sv: {
    vat: 'Momsreg.nr (om det finns)',
    register: 'Organisationsnummer (om det finns)',
    ein: 'EIN (om det finns)',
    einHint:
      'Amerikanskt arbetsgivarnummer (Employer Identification Number), om du har ett. Ange inte ditt Social Security-nummer.',
    badVat: 'Numret börjar med {prefix}, sedan 2–12 bokstäver eller siffror.',
    badRegister: 'Högst 30 tecken.',
    badEin: 'Ett EIN har 9 siffror, t.ex. 12-3456789.',
    hintVat: 'Namn, adress, momsreg.nr',
    hintEin: 'Namn, adress, EIN',
  },
  fi: {
    vat: 'ALV-numero (jos on)',
    register: 'Yritysrekisterin numero / Y-tunnus (jos on)',
    ein: 'EIN (jos on)',
    einHint:
      'Yhdysvaltalainen työnantajan tunnusnumero, jos sellainen on. Älä syötä Social Security -numeroa.',
    badVat: 'Numeron alussa on {prefix}, sitten 2–12 kirjainta tai numeroa.',
    badRegister: 'Enintään 30 merkkiä.',
    badEin: 'EIN:ssä on 9 numeroa, esim. 12-3456789.',
    hintVat: 'Nimi, osoite, ALV-numero',
    hintEin: 'Nimi, osoite, EIN',
  },
  el: {
    vat: 'ΑΦΜ για ΦΠΑ (αν υπάρχει)',
    register: 'Αριθμός ΓΕΜΗ / μητρώου (αν υπάρχει)',
    ein: 'EIN (αν υπάρχει)',
    einHint:
      'Αριθμός εργοδότη στις ΗΠΑ (Employer Identification Number), αν έχετε. Μην γράψετε τον αριθμό Social Security.',
    badVat: 'Ο αριθμός αρχίζει με {prefix} και έχει ακόμη 2–12 γράμματα ή ψηφία.',
    badRegister: 'Έως 30 χαρακτήρες.',
    badEin: 'Το EIN έχει 9 ψηφία, π.χ. 12-3456789.',
    hintVat: 'Επωνυμία, διεύθυνση, ΑΦΜ για ΦΠΑ',
    hintEin: 'Επωνυμία, διεύθυνση, EIN',
  },
  hu: {
    vat: 'Közösségi adószám (ha van)',
    register: 'Cégjegyzékszám (ha van)',
    ein: 'EIN (ha van)',
    einHint:
      'Amerikai munkáltatói azonosító (Employer Identification Number), ha van. Ne a Social Security számot adja meg.',
    badVat: 'A szám elején {prefix} áll, utána 2–12 betű vagy számjegy.',
    badRegister: 'Legfeljebb 30 karakter.',
    badEin: 'Az EIN 9 számjegyből áll, pl. 12-3456789.',
    hintVat: 'Név, cím, közösségi adószám',
    hintEin: 'Név, cím, EIN',
  },
};
