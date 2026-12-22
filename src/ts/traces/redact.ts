import { createHash, createHmac, randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, statSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { anyCase, literal as escaped, rx, translate } from "./patterns";

export type Json = boolean | number | string | Json[] | { [key: string]: Json } | null;
export type JsonObject = { [key: string]: Json };
type Owner = readonly [kind: string, value: string];
type Fill = (match: RegExpExecArray) => string;

const R = String.raw;
export const TOO_DEEP = "<nested too deep to keep>";
export const MAX_DEPTH = 200;
export const REPLAY_BASE = 1000;
const KINDS = ["name", "email", "phone", "address", "code", "card", "secret", "id"];
export const PLACEHOLDER_SOURCE = `<(?:${KINDS.join("|")})-[0-9]+>`;
const PLACEHOLDER = new RegExp(PLACEHOLDER_SOURCE, "u");
const PLACEHOLDERS = new RegExp(PLACEHOLDER_SOURCE, "gu");
const PLACEHOLDER_SPLIT = new RegExp(`(${PLACEHOLDER_SOURCE})`, "u");
const WHOLE_PLACEHOLDER = new RegExp(`^${PLACEHOLDER_SOURCE}$`, "u");
const SHORT_NUMBER_KINDS = new Set(["code", "card", "id", "address", "secret"]);
const WORD = rx(R`[^\W_]+`, "g");
const IDENTIFIER = /^[a-z_$][A-Za-z0-9_$.-]{0,63}$/;
const NOT_PHONE_BEFORE = rx(R`(?i)\b(?:order|invoice|ref|reference|confirmation|tracking|ticket|case|po|receipt|booking)\s*(?:#|no\.?|number|id)?\s*[:#]?\s*$`);
const UPPER = R`A-Z\u00c0-\u00d6\u00d8-\u00de\u0100-\u024f\u1e00-\u1eff\u0391-\u03a9\u0410-\u042f`;
const LOWER = R`a-z\u00df-\u00f6\u00f8-\u00ff\u0100-\u024f\u1e00-\u1eff\u03b1-\u03c9\u0430-\u044f'\u2019`;
const JOINED = `(?:['\\u2019-]?[${UPPER}][${LOWER}]+)*`;
const CAPITAL_RUN = rx(R`(?<![^\W\d_])[${UPPER}][${LOWER}]+${JOINED}(?:[ \t]+[${UPPER}][${LOWER}]*${JOINED}){1,3}(?![^\W\d_])`, "g");
const LEFTOVER = rx(R`[^\W_]{4,}`);
const NOT_SECRET_WORDS = new Set(["none", "null", "true", "false", "bearer", "basic", "token", "redacted", "unset", "empty"]);

const DOCUMENT_PARENTS = /(?:^|_)(?:(?:identity_|travel_)?documents?|passports?|ids)$/;
const LOYALTY_PARENTS = /(?:^|_)(?:loyalty(?:_?(?:programs?|numbers?|accounts?))?|frequent_?flyers?|rewards|memberships?)$/;
const DOCUMENT_FIELDS = ["number", "unique_identifier", "document_number", "value", "member_id", "membership_number", "id"];
const LOGIN_SIBLINGS = ["user", "username", "user_name", "login", "userid", "user_id"];
const SECRET_KEYS =
  /(?:^|_)(?:password|passwd|pwd|passphrase|passcode|secret|token|api_?key|authorization|auth|cookie|session|credential|(?:private|signing|stripe|access|secret|encryption|client|master|license)_?key|client_?secret)s?$/;
const CODE_KEYS = /(?:^|_)(?:code|otp|pin|verification(?:_code)?|2fa|mfa|security_?code|cvv|cvc|csc|cvv2)$/;
const NOT_CODE_KEYS =
  /(?:status|error|response|http|exit|return|reason|result|country|currency|language|lang|locale|region|state|product|item|sku|promo|coupon|discount|color|colour|font|area|dial|iata|icao|airport|airline|station|store|branch|tax|unit|zip|postal|post)_?code$/;
const CARD_KEYS = /(?:^|_)(?:card_?number|card_?no|pan|exp|expiry|expiration|(?:card_?)?exp_?date|exp_?month|exp_?year|card_?exp)$/;
const ID_KEYS =
  /(?:^|_)(?:ssn|sin|social_?security(?:_?number)?|passport(?:_?number|_?no)?|national_?id|tax_?id|tin|drivers?_?licen[cs]e(?:_?(?:number|no))?|dl_?number|licen[cs]e_?number|dob|date_?of_?birth|birth_?date|birthday|(?:bank_?)?account_?(?:number|no)|bank_?account|routing_?(?:number|no)?|aba|iban|sort_?code|bsb|acct(?:_?(?:number|no|num))?|born_?on|unique_identifier|document_?(?:number|no)|passport_?id|known_?traveler(?:_?(?:number|no|id))?|ktn|redress(?:_?(?:number|no))?|frequent_?flyer(?:_?(?:number|no|id))?|loyalty_?(?:number|no|id)|membership_?(?:number|no)|aadhaa?r(?:_?(?:number|no))?|cpf|cnpj|nric|nino|pesel|curp|dni|nie|bsn|personnummer|codice_?fiscale|ssn_?last4)$/;
const PEOPLE =
  "contact|recipient|sender|customer|client|driver|courier|owner|guest|attendee|passenger|traveler|traveller|patient|member|buyer|seller|payee|payer|organizer|organiser|requester|assignee|reviewer|author|person|user|account_?holder|cardholder|beneficiary|employee|manager|friend|spouse|partner|parent|child|doctor|dentist|nurse|rider|agent|tenant|landlord|student|teacher|coach|caller|invitee|participant|signer|children|kids?|people|persons|family|household|guardian|physician|visitor|applicant|receiver|holder|recipient|consignee|insured|subscriber|claimant|resident|occupant|caregiver|attorney|lawyer|witness|ship_?to|bill_?to|deliver_?to|addressee|emergency_?contact|next_?of_?kin|who|provider|clinician|therapist|technician|sales_?rep|rep|instructor|worker|pcp|shopper|dasher|staff|surgeon|pharmacist|counselor|counsellor|hygienist|dietitian|tutor|cleaner|nanny|sitter|walker|plumber|electrician|contractor|handyman|stylist|trainer|supervisor|reports_?to|approver|candidate|booker|pax|interviewer|recruiter|referrer|referee|mentor|mentee|hiring_?manager|line_?manager|delegate|chaperone|companion|lead_?passenger";
const NAME_KEYS = new RegExp(
  `(?:^|_)(?:(?:${PEOPLE})s?(?:_?(?:name|names|full_?name|first_?name|last_?name))?|(?:first|last|full|given|family|middle|maiden|nick|display|legal|preferred|real|sur|fore)_?name|names|username|attn|signed_?by|name_?on_?card)$`
);
const EXPLICIT_NAME_KEYS = /(?:^|_)(?:(?:first|last|full|given|family|middle|sur|fore)_?name|surname|forename)$/;
const LOGIN_KEYS = /(?:^|_)(?:username|user_?name|login|handle|nick_?name|display_?name)$/;
const NOT_NAME_KEYS =
  /(?:file|tab|sheet|product|item|store|app|step|command|tool|event|kind|host|package|model|branch|repo|bucket|table|column|field|queue|topic|channel|project|service|domain|device|brand|company|business|merchant|vendor|org|organization|organisation|team|plan|category|city|country|state|region|street|label|title|role|type|class|bank|school|venue|place|restaurant|hotel|airline|airport|station|course|dish|recipe|group|list|folder|doc|document|page|site|server|cluster|namespace|pod|image|container|job|workflow|zone|network|font|color|colour|style|theme|tag|metric|test|feature|flag|env|variable|var|param|attribute|attr|property|prop|method|function|func|module|library|lib|dataset|database|db|schema|index|key|secret|cookie|header|stage|status|plugin|extension|skill|agent_?type|unit|account|workspace|org_?unit|calendar|playlist|album|song|track|show|movie|book|game|font|asset|resource|bundle|release|version|tier|sku|currency)_?names?$/;
const GENERIC_NAME_KEY = /._name$|._by$|(?:^|_)assigned_to$/;
const ADDRESS_KEYS =
  /(?:^|_)(?:address|street|addr|address_?line_?\d?|address_?\d|street_?\d|line_?[12]|postal_?code|post_?code|zip(?:_?code)?|ship_?to|bill_?to|delivery_?address|home_?address|mailing_?address|billing_?address|shipping_?address|pickup_?address|dropoff_?address|residential_?address)$/;
const STREET_KEYS = /(?:^|_)(?:street|street_?name|road|address_?line_?1|line_?1|address1)$/;
const HOUSE_KEYS = /^(?:(?:house_?|street_?|building_?)?(?:num|number|no|nr)|house|building)$/;
const HOUSE_PREFIX = rx(R`(?<![\w$.])\d{1,6}-(?=<address-\d+>)`, "g");
const POSTAL_KEYS = /(?:^|_)(?:postal|post|zip)_?code$/;
const EMAIL_KEYS = /(?:^|_)(?:email|e_?mail|emails)(?:_?address)?$/;
const PHONE_KEYS = /(?:^|_)(?:phone|mobile|cell_?phone|tel|telephone|sms|whatsapp|fax)(?:_?number)?s?$/;
const PERSON_KEYS = [EMAIL_KEYS, PHONE_KEYS, ADDRESS_KEYS];
const MESSAGE_KEYS = ["subject", "body", "message", "text", "html"];
const BUSINESS_NAME = rx(
  R`(?:\w['\u2019]s\b|\b(?:Inc|LLC|Ltd|Co|Corp|Market|Store|Shop|Cafe|Restaurant|Bakery|Grocery|Pharmacy|Bank|Hotel|Foods|Supermarket|Deli|Bar|Grill|Kitchen|Salon|Clinic|Hospital)\b)`
);
const PART_KEYS = ["first", "last", "given", "family", "surname", "middle", "forename"];
const GDS_NAME = /^[A-Z][A-Z'-]+(?: [A-Z][A-Z'-]+)*\/[A-Z][A-Z'-]+(?: [A-Z][A-Z'-]+)*$/;
const BUSINESS_KEYS = ["hours", "website", "url", "category", "store_id", "place_id", "rating", "menu", "price_level"];

const EMAIL_SOURCE = R`(?<![\w.+-])[\w.+-]+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?![\w-])`;
const EMAIL = rx(EMAIL_SOURCE);
const WHOLE_EMAIL = rx(`^(?:${EMAIL_SOURCE})$`);
const PLACEHOLDER_OR_EMAIL_SPLIT = new RegExp(`(${PLACEHOLDER_SOURCE}|${EMAIL.source})`, "u");
const DISPLAY_NAME = rx(R`(?<![\w<])([A-Z][\w'\u2019.-]*(?:[ \t]+[A-Z][\w'\u2019.-]*){0,3})[ \t]*<[ \t]*${EMAIL_SOURCE}[ \t]*>`, "g");
const PHONE = rx(
  [
    R`(?<![\w+$.])(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s./-])\d{3}[\s.-]\d{4}(?!\d)`,
    R`(?<![\w+$.-])(?:\+?1)?[2-9]\d{2}[2-9]\d{6}(?!\w)`,
    R`(?<![\w+])\+\d{1,3}(?:[\s.-]?\(?\d{1,5}\)?){1,5}(?!\w)`,
    R`(?<![\w+.])(?<!\d )(?:00\d{1,3}[\s.-]?|0)\d{1,4}[\s.-]\d{3,4}[\s.-]\d{3,4}(?!\w|[\s.-]\d)`,
    R`(?<![\w+.])(?<!\d )0\d(?:[\s.-]\d{2}){4}(?!\w|[\s.-]\d)`,
    R`(?<![\w+.])(?<!\d )0\d{1,4}[\s.-]\d{5,8}(?!\w|[\s.-]\d)`,
    R`(?<![\w+.])\(0\d{1,4}\)\s?\d{3,4}[\s.-]?\d{3,4}(?!\w|[\s.-]\d)`,
    R`(?<![\w+.])\(\d{2,3}\)\s?\d{4,5}-\d{4}(?!\w)`,
    R`(?<![\w+.])(?<!\d )07\d{3}[\s.-]?\d{6}(?!\w|[\s.-]\d)`,
    R`(?<![\w+.])8[ \t]?\(\d{3,5}\)[ \t]?\d{1,3}-\d{2}-\d{2}(?!\d)`
  ].join("|")
);
const SURE_TYPES = "St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Drive|Ln|Lane|Ct|Pkwy|Parkway|Hwy|Highway|Ter|Terrace|Cres|Crescent|Alley";
const UNSURE_TYPES = "Dr|Way|Court|Pl|Place|Cir|Circle|Sq|Square|Loop|Trl|Trail|Close|Row|Mews";
const UNIT = R`(?:,?\s*(?:#|Apt\.?|Apartment|Unit|Suite|Ste\.?|Fl\.?|Floor)\s*[\w-]+)?`;
const CITY_TAIL = R`(?:,?\s+[A-Z][A-Za-z.'-]+(?:\s[A-Z][A-Za-z.'-]+){0,2},?\s+[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?(?![\w])|,\s*[A-Z][A-Za-z .'-]{1,30}(?:,\s*[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?)?|,?\s+[A-Z]{2}\s+\d{5}(?:-\d{4})?)?`;
const STATE_TAIL = R`,?\s+[A-Z][A-Za-z.'-]+(?:[ \t][A-Z][A-Za-z.'-]+){0,2},?[ \t]+[A-Z]{2}(?:[ \t]+\d{5}(?:-\d{4})?)?(?!\w)`;
const UNIT_WORDS = R`(?:Apt|Apartment|Unit|Suite|Ste|Fl|Floor|N|S|E|W|NE|NW|SE|SW)\b`;
const STREET_START = R`(?<![\w$.])(?:(?:Unit|Flat|Apt|Suite)\s*\d+[A-Za-z]?\s*/\s*)?\d{1,6}(?:-\d{1,6})?[A-Za-z]?(?:\s+(?:[NSEW]|NE|NW|SE|SW))?(?:\s+[A-Z0-9][\w'.-]*){1,4}\s+`;
const DIRECTION = R`(?:\s+(?:[NSEW]|NE|NW|SE|SW)\b)?`;
const ADDRESS = rx(
  R`${STREET_START}(?:${SURE_TYPES})\b\.?(?<!\.)${DIRECTION}${UNIT}${CITY_TAIL}|(?<![\w$.])\d{2,6}[A-Za-z]?(?:\s+[A-Z0-9][\w'.-]*){1,4}\s+(?:${UNSURE_TYPES})\b${DIRECTION}${UNIT}(?:${STATE_TAIL}|(?!\s+(?!${UNIT_WORDS})[A-Z][a-z]))`
);
const NO_TYPE_ADDRESS = rx(R`(?<![\w$.])\d{1,6}(?:\s+[A-Za-z0-9.'-]+){1,4},\s*[A-Z][A-Za-z .'-]{1,30},\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?`);
const LOWER_ADDRESS = rx(
  R`(?<![\w$.])\d{2,6}(?:\s+(?:[a-z][\w'-]*|\d+(?:st|nd|rd|th)))(?:\s+(?:[a-z][\w'-]*|\d+(?:st|nd|rd|th))){0,2}\s+(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|lane|ln|court|ct|place|pl|parkway|pkwy|terrace|crescent|way|dr|cir|circle|trl|trail|hwy|highway)\b\.?(?:,?\s*(?:#|apt\.?|unit|suite|ste\.?)\s*[\w-]+)?(?:,?\s+[a-z]+(?:\s[a-z]+)?,?\s+[a-z]{2}(?:\s+\d{5})?(?!\w))?`
);
const UK_POSTCODE = R`[A-Z]{1,2}\d[A-Z\d]?[ \t]?\d[A-Z]{2}`;
const UK_ADDRESS = rx(
  R`(?<![\w$.])\d{1,5}[A-Za-z]?[ \t]+[A-Z][a-z]+(?:[ \t][A-Z][a-z]+){0,2},[ \t]*[A-Z][a-z]+(?:[ \t][A-Z][a-z]+){0,2},?[ \t]+${UK_POSTCODE}(?![\w-])`
);
const IN_ADDRESS = rx(
  R`\b(?:${anyCase("flat|apartment|apt|house|door|plot|villa")})\b\.?[ \t]*(?:${anyCase("no")}\.?[ \t]*)?\d+[A-Za-z]?(?:-\d+)?,(?:[ \t]*[^,\n]{2,40},){1,5}[ \t]*[A-Z][a-z]+(?:[ \t][A-Z][a-z]+)?[ \t]*[-\u2013]?[ \t]*\d{6}(?!\d)`
);
const SSR_DOCS = rx(
  R`(?i)(\bSSR[ \t]+DOCS[ \t]+\S+[ \t]+\S+[ \t]+[A-Z]/[A-Z]{3}/)([A-Z0-9]+)(/[A-Z]{3}/)(\d{2}[A-Z]{3}\d{2})(/[MFU]I?/\d{2}[A-Z]{3}\d{2}/)([^\s/]+)(/)([^\s/]+)`
);
const PO_BOX = rx(R`(?i)\bP\.?\s?O\.?\s+Box\s+\d+`);
const CODE_WORDS =
  "code|otp|pin|passcode|verification|one[- ]time|security code|2fa|mfa|combo|lockbox|bestätigungscode|sicherheitscode|anmeldecode|verifizierungscode|zugangscode|código|codigo|codice|kod|код|코드|인증번호";
const CJK_CODE_WORDS = "認証コード|確認コード|ワンタイムパスワード|コード|验证码|驗證碼|校验码";
const NOT_CODE_WORDS =
  "(?:promo|coupon|discount|error|status|zip|area|country|currency|product|item|exit|http|tax|postal|confirmation|booking|reservation|order|tracking|reference|discount|airport|fare|class|seat)";
const CODE_VALUE = R`(?:\d{2}(?:-\d{2}){2,3}(?![\d-])|\d{3}[- ]\d{3}|(?=[A-Z0-9-]*\d)[A-Z0-9]{3}-[A-Z0-9]{3,4}(?![\w-])|(?:\d ){3,7}\d|\d{2}(?: \d{2}){2,3}(?!\d)|\d{4,8}|(?=[A-Z0-9]*\d)[A-Z0-9]{6,8})`;
const CODE = rx(
  R`(?i)((?:\b(?:${CODE_WORDS})\b|${CJK_CODE_WORDS})(?:<(?!code-|card-)[^>\n]{0,20}>|(?![.!?]\s)[^\d<]){0,60}?)(?<![\d$.])(${CODE_VALUE})(?!\d|\.\d|[A-Za-z])`
);
const CODE_FIRST = rx(
  R`(?i)(?<![\d$.])(\d{3}[- ]\d{3}|\d{4,8})(?!\d|\.\d)(?=\s+(?:is|=|:|as|est|es|ist|é|è)\s+(?:(?![.!?]\s)[^\n]){0,48}?\b(?:${CODE_WORDS})\b)`
);
const NOT_CODE_BEFORE = rx(R`(?i)\b${NOT_CODE_WORDS}\s+$`);
const CODE_ENTER = rx(R`(?i)(\b(?:enter|use|type|input)\s+)(\d{4,8})\b(?=[^\n]{0,40}\b(?:verify|confirm|code|pin|sign|log|access))`);
const PASSWORD_TEXT = rx(
  R`(?i)((?<![^\W_])(?:password|passwd|pwd|pw|passphrase|pin)(?:\"?\s*[:=]\s*\"?|\s+(?:is|was)\s+(?:(?:set|changed|reset)\s+to\s+)?|\s+(?:set|changed|reset)\s+to\s+|\s+(?=[^\s,;\"]*\d)(?=[^\s,;\"]*[A-Za-z])))(?!is\b|was\b|not\b|set\b)([^\s,;\"]+)`
);
const SECRET_ASSIGN = rx(
  R`(?i)(\b(?:client_?secret|api_?key|apikey|app_?secret|access_?token|refresh_?token|auth_?token|secret_?key|private_?key|secret)\s*[=:]\s*\"?)(?!(?:none|null|true|false|unset|empty|redacted)\b)([^\s,;&\"'<>]{6,})`
);
const SSN = rx(R`(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])|(?<!\d)(?<!\d )\d{3} \d{2} \d{4}(?!\d| \d)`);
const URL_PASSWORD = rx(R`(://[^:/\s@<>]+:)([^@/\s<>]+)(?=@)`);
const QUERY_VALUE = rx(R`(?<=[?&])([\w.-]+=)([^&\s#\"'<>]+)`, "g");
const INITIAL = rx(R`(?<![^\W\d_])[${UPPER}]\.[ \t]?(?=<name-\d+>)`, "g");
const EU_STREET = R`rue|avenue|av\.|boulevard|bd|place|chemin|allée|impasse|quai|via|viale|piazza|corso|calle|avenida|carrer|avinguda|rua|praça|strada|plaza|paseo|camino|ulica|ul\.`;
const POST_TAIL = R`(?:,?[ \t]*(?:\d{2}-\d{3}|\d{4,5})[ \t]+[A-ZÀ-ÞĀ-ɏ][\wÀ-ɏ-]+)?`;
const EU_ADDRESS = rx(
  [
    R`(?<![\w$.])\d{1,5}[A-Za-z]?,?[ \t]+(?:${anyCase(EU_STREET)})[ \t]+(?:[\wÀ-ÿ'\u2019-]+[ \t]?){1,4}${POST_TAIL}`,
    R`(?<![\w])[A-ZÄÖÜ][\wäöüß-]*(?:straße|strasse|str\.|weg|platz|gasse|allee|ring|damm|ufer|laan|straat|gracht|plein|vej|gade|gatan|vägen|veien)[ \t]+\d{1,5}[a-z]?${POST_TAIL}`,
    R`(?<![\w])(?:Calle|Via|Rua|Avenida|Carrer|Avinguda|Rue|Plaza|Paseo|ul\.|al\.|ulica|aleja)[ \t]+(?:[\wÀ-ɏ'\u2019-]+[ \t]){1,4},?[ \t]*\d{1,5}[a-z]?${POST_TAIL}`
  ].join("|")
);
const JP_ADDRESS = rx(
  R`(?<![\w-])\d{1,4}-\d{1,4}(?:-\d{1,4})?[ \t]+[A-Z][\w-]+,[ \t]*[A-Z][\w]*-(?:ku|shi|machi|cho|gun)\b(?:,[ \t]*[A-Z][\w-]+)*(?:[ \t]+\d{3}-\d{4})?|〒\d{3}-\d{4}`
);
const ADDRESS_REMNANT = rx(
  R`(<address-\d+>(?:,?[ \t]*[^\W\d_](?:[^\W\d_]|['.])*(?![\w])(?:[ \t]+[^\W\d_](?:[^\W\d_]|['.])*(?![\w])){0,2}(?:[ \t]*-[ \t]*[A-Z]{2})?,?[ \t]*|[ \t]?(?:(?:VIC|NSW|QLD|SA|WA|TAS|ACT|NT)[ \t]+)?))((?:[A-Z]{1,2}\d[A-Z\d]?[ \t]?\d[A-Z]{2}|\d{3}-\d{4}|\d{5}-\d{3}|\d{4,5}(?:-\d{3,4})?))(?![\w-])`
);
const ACCOUNT_TEXT = rx(R`(?i)\b((?:bank |checking |savings )?account\s*[:#]?\s*)(\d{8,17})(?!\d)`);
const LOCAL_PHONE = rx(
  R`(?i)(\b(?:call|text|phone|tel|cell|mobile|ph|whatsapp)\b\.?:?\s*(?:me\s+)?(?:at\s+|on\s+)?)(\d{3}-\d{4}|[6-9]\d{4}[ -]?\d{5})(?![\w-])`
);
const UNIT_START = rx(R`(?i),\s*(?:#|Apt\b|Apartment\b|Unit\b|Suite\b|Ste\b|Fl\b|Floor\b)`, "y");
const CITY_STATE = rx(R`\s+[A-Z][A-Za-z.'-]+(?:\s[A-Z][A-Za-z.'-]+){0,2},?\s+[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?$|,?\s+[A-Z]{2}\s+\d{5}(?:-\d{4})?$`);
const ZIP_END = rx(R`(?<!\d)\d{5}(?:-\d{4})?$`);
const TITLES = new Set(["dr", "mr", "mrs", "ms", "mx", "prof", "rev", "fr", "sir", "dame", "hon", "jr", "sr"]);
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const IBAN = rx(R`\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b`);
const NI_NUMBER = rx(R`\b[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b`);
const ID_TEXT = rx(
  R`(?i)\b((?:SSN|social security(?: number| no\.?)?|SIN|social insurance(?: number)?|passport(?: number| no\.?| #)?|date of birth|DOB|born(?: on)?|(?:bank )?account(?: number| no\.?| #)|acct(?: #| no\.?)?|routing(?: number| no\.?)?|ABA|sort code|IBAN|national insurance(?: number)?|NI number|tax id|TIN|ITIN|EIN|driver'?s? licen[cs]e(?: number| no\.?| #)?|DL ?(?:#|number|no\.?)|known traveler(?: number| no\.?| #)?|KTN|redress(?: number| no\.?| #)?|frequent flyer(?: number| no\.?| #)?|loyalty(?: number| no\.?| #)|member(?:ship)? (?:number|no\.?|#)|Aadhaa?r|CPF|CNPJ|NRIC|PESEL|CURP|DNI)(?![^\W\d_])\s*[:#]?\s*)([A-Z0-9](?:[A-Z0-9./-]| (?=[A-Z0-9]*\d)){3,22}[A-Z0-9])`
);
const DATE_WORDS = "Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";
const DOB_TEXT = rx(
  R`(?i)\b((?:date of birth|DOB|born(?: on)?|birthday)\s*[:#]?\s*)(\d{1,2}\s+(?:${DATE_WORDS})[a-z]*\.?,?\s+\d{4}|(?:${DATE_WORDS})[a-z]*\.?\s+\d{1,2},?\s+\d{4})`
);
const EXPIRY_TEXT = rx(R`(?i)\b(exp(?:iry|ires|iration)?(?: date)?\s*[:.]?\s*)(\d{1,2}\s?/\s?\d{2,4})(?![\d/])`);
const CVV_TEXT = rx(R`(?i)\b((?:cvv2?|cvc|csc)\s*[:#]?\s*)(\d{3,4})(?!\d)`);
const CARD = rx(R`(?<!\d)(?:3[47]\d{2}[ -]?\d{6}[ -]?\d{5}|[2-6]\d{3}(?:[ -]?\d{4}){2}[ -]?\d{1,4}(?:[ -]?\d{3})?)(?!\d)`);
const BEARER = rx(R`(?i)\b(bearer|basic|token)\s+([A-Za-z0-9._~+/=-]{12,})`);
const KNOWN_TOKENS = rx(
  R`(?<![\w-])(?:xox[abprsoe]-[A-Za-z0-9-]{10,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{16,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|shp(?:at|ss|ca|pa)_[A-Fa-f0-9]{24,}|https://hooks\.slack\.com/services/[A-Za-z0-9/_-]{16,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})`
);
const AWS_SECRET = rx(R`(?<![\w/+=])(?=[A-Za-z0-9/+]*[/+])[A-Za-z0-9/+]{40}(?![\w/+=])`);
const TOKEN = rx(R`(?<![\w-])[A-Za-z0-9_-]{20,}(?![\w-])`);
const APOSTROPHES = "'\u2019-";
const NAME_PART = rx(R`[^\W\d_]+(?:[${APOSTROPHES}][^\W\d_]+)*`, "g");
const APOSTROPHE_SPLIT = new RegExp(`[${APOSTROPHES}]`, "u");
const PERSON_WORD = rx(R`^[^\W\d_]+(?:[.${APOSTROPHES}][^\W\d_]*)*$`);
const NOT_SECRET_ID =
  /^(?:ch|py|pi|pm|cus|evt|in|ii|sub|si|price|prod|txn|po|tr|re|dp|seti|src|card|ba|acct|file|cs_test|cs_live|pk_test|pk_live|plink|inv|ord|msg|req|job|run)_/;

const words = (text: string): string[] => text.split(/\s+/u).filter(Boolean);
const digitCount = (text: string): number => text.match(/\p{Nd}/gu)?.length ?? 0;
const onlyDigits = (text: string): string => text.replace(/\P{Nd}/gu, "");
const isDigits = (text: string): boolean => /^\p{Nd}+$/u.test(text);
const isLower = (text: string): boolean => text === text.toLowerCase() && text !== text.toUpperCase();
const isUpper = (text: string): boolean => text === text.toUpperCase() && text !== text.toLowerCase();
const titled = (text: string): string => text.toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (c) => c.toUpperCase());

function capital(word: string): boolean {
  const first = [...word][0] ?? "";
  return /\p{L}/u.test(first) && (isUpper(first) || first.toLowerCase() === first.toUpperCase());
}

function ibanOk(text: string): boolean {
  const compact = text.replaceAll(" ", "").toUpperCase();
  if (digitCount(compact) < 6 || compact.length < 15 || compact.length > 34) return false;
  let remainder = 0;
  for (const char of compact.slice(4) + compact.slice(0, 4)) {
    for (const digit of String(parseInt(char, 36))) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

function luhn(digits: string): boolean {
  let total = 0;
  [...digits].reverse().forEach((char, index) => {
    let value = Number(char);
    if (index % 2) value = value > 4 ? value * 2 - 9 : value * 2;
    total += value;
  });
  return total % 10 === 0;
}

function secretLike(text: string): boolean {
  if (NOT_SECRET_ID.test(text) || text === text.toLowerCase()) return false;
  return text.split(/[-_]/).some((part) => part.length >= 20 && /\p{Nd}/u.test(part) && /\p{L}/u.test(part) && !/^[0-9a-f]+$/.test(part));
}

export function snake(key: string): string {
  return key
    .trim()
    .replace(/(?<=[a-z0-9])(?=[A-Z])/g, "_")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function expandHome(file: string): string {
  return file === "~" || file.startsWith("~/") ? join(process.env.HOME || homedir(), file.slice(1)) : file;
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export function traceKey(create: boolean): Buffer | null {
  const given = (process.env.TRACES_KEY ?? "").trim();
  if (given) return Buffer.from(given);
  const file = expandHome(process.env.TRACES_KEY_FILE ?? "~/.config/traces/key");
  const read = (): Buffer | null => {
    const found = readFileSync(file, "utf8").trim();
    return found ? Buffer.from(found) : null;
  };
  if (isFile(file)) return read();
  if (!create) return null;
  try {
    mkdirSync(dirname(file), { recursive: true });
    const handle = openSync(file, "wx", 0o600);
    writeSync(handle, `${randomBytes(32).toString("hex")}\n`);
    closeSync(handle);
  } catch {
    return null;
  }
  return read();
}

export function keyId(key: Buffer): string {
  return createHash("sha256").update("traces-key-id:").update(key).digest("hex").slice(0, 12);
}

function normal(kind: string, value: string): string {
  const text = value.normalize("NFC").trim().toLowerCase();
  if (kind === "phone") {
    const digits = onlyDigits(text);
    return digits.length >= 9 ? digits.slice(-9) : digits;
  }
  if (kind === "card" && /^[\d\s-]{13,23}$/.test(text)) return onlyDigits(text);
  return text;
}

export function digest(key: Buffer, kind: string, value: string): string {
  return createHmac("sha256", key)
    .update(`${kind}:${normal(kind, value)}`)
    .digest("hex")
    .slice(0, 24);
}

function configuredNames(): string[] {
  const names = (process.env.TRACES_REDACT_NAMES ?? "").split(",").map((n) => n.trim());
  const file = expandHome(process.env.TRACES_NAMES_FILE ?? "~/.config/traces/names.txt");
  if (isFile(file))
    names.push(
      ...readFileSync(file, "utf8")
        .split(/\r?\n/)
        .map((n) => n.trim())
    );
  return [...new Set(names)].filter((n) => n.length >= 2).sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
}

function nameParts(value: string): string[] {
  const found: string[] = [];
  for (const [word] of value.matchAll(NAME_PART)) {
    if (!capital(word) || TITLES.has(word.toLowerCase())) continue;
    found.push(word, ...word.split(APOSTROPHE_SPLIT).filter((piece) => piece !== word && capital(piece)));
  }
  if (found.length === 0 && words(value).every((w) => PERSON_WORD.test(w) && w === w.toLowerCase())) {
    found.push(...[...value.matchAll(NAME_PART)].map((m) => m[0]).filter((w) => w.length >= 2));
  }
  return found.filter((part) => part.length >= 2 || [...part].some((c) => c.charCodeAt(0) > 127));
}

function personShaped(text: string): boolean {
  const parts = words(text);
  return parts.length >= 2 && parts.length <= 4 && parts.every((w) => capital(w) && PERSON_WORD.test(w)) && parts.some((w) => !isUpper(w));
}

function lowerPerson(text: string, name: string): boolean {
  const parts = words(text);
  if (parts.length === 0 || !parts.every((w) => PERSON_WORD.test(w) && w === w.toLowerCase())) return false;
  if (EXPLICIT_NAME_KEYS.test(name)) return parts.length <= 4;
  return !LOGIN_KEYS.test(name) && parts.length >= 2 && parts.length <= 4;
}

function shaped(kind: string, text: string, name: string): boolean {
  const digits = digitCount(text);
  const trimmed = text.trim();
  if (kind === "email") return text.includes("@");
  if (kind === "phone") return digits >= 7;
  if (kind === "code") return digits >= 3 && text.length >= 3 && text.length <= 12;
  if (kind === "card") return digits >= 2;
  if (kind === "address") {
    if (POSTAL_KEYS.test(name) || /(?:^|_)street(?:_?name)?$/.test(name)) return trimmed.length >= 3;
    return text.length >= 5 && (digits > 0 || trimmed.includes(" "));
  }
  if (kind === "secret") return text.length >= 4 && !NOT_SECRET_WORDS.has(trimmed.toLowerCase());
  if (kind === "id") return digits >= 4 || (digits >= 1 && trimmed.length >= 6 && !/\s/u.test(trimmed));
  if (GDS_NAME.test(trimmed)) return true;
  if (digits && !LOGIN_KEYS.test(name)) return false;
  if (GENERIC_NAME_KEY.test(name) && !NAME_KEYS.test(name)) return personShaped(trimmed);
  const letters = /\p{L}/u.test(text);
  if (letters && lowerPerson(text, name)) return true;
  return letters && (LOGIN_KEYS.test(name) || [...text.matchAll(NAME_PART)].some((m) => capital(m[0])));
}

function kindOf(name: string): string | null {
  if (POSTAL_KEYS.test(name)) return "address";
  if (NOT_CODE_KEYS.test(name)) return null;
  const rules: [RegExp, string][] = [
    [ID_KEYS, "id"],
    [CARD_KEYS, "card"],
    [SECRET_KEYS, "secret"],
    [CODE_KEYS, "code"],
    [EMAIL_KEYS, "email"],
    [PHONE_KEYS, "phone"],
    [ADDRESS_KEYS, "address"]
  ];
  const found = rules.find(([pattern]) => pattern.test(name));
  if (found) return found[1];
  return (NAME_KEYS.test(name) || GENERIC_NAME_KEY.test(name)) && !NOT_NAME_KEYS.test(name) ? "name" : null;
}

const scanners = new WeakMap<RegExp, RegExp>();

function scanner(pattern: RegExp): RegExp {
  let found = scanners.get(pattern);
  if (!found) {
    found = new RegExp(pattern.source, `${pattern.flags.replace(/[gd]/g, "")}gd`);
    scanners.set(pattern, found);
  }
  return found;
}

function substitute(pattern: RegExp, fill: Fill, text: string, value = 0): string {
  const taken = [...text.matchAll(PLACEHOLDERS)].map((m) => [m.index, m.index + m[0].length] as const);
  const search = scanner(pattern);
  let out = "";
  let at = 0;
  for (;;) {
    search.lastIndex = at;
    const match = search.exec(text);
    if (!match) break;
    const start = match.index;
    const end = start + match[0].length;
    const [low, high] = match.indices?.[value] ?? [start, end];
    const hit = taken.find(([a, b]) => a < high && low < b)?.[1];
    const step = Math.max(hit ?? end, start + 1, at + 1);
    out += hit !== undefined ? text.slice(at, step) : text.slice(at, start) + fill(match) + text.slice(end, step);
    at = step;
  }
  return out + text.slice(at);
}

function unquote(raw: string): string {
  return raw.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => Buffer.from(run.replaceAll("%", ""), "hex").toString("utf8"));
}

function quote(text: string, safe: string, plus: boolean): string {
  let out = "";
  for (const char of text) {
    if (/[A-Za-z0-9_.~-]/.test(char) || safe.includes(char)) out += char;
    else if (plus && char === " ") out += "+";
    else out += [...Buffer.from(char)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`).join("");
  }
  return out;
}

export class Redactor {
  readonly counts: Record<string, number> = {};
  readonly origin = new Map<string, Owner>();
  private readonly seen = new Map<string, string>();
  private readonly exact = new Map<string, Owner>();
  private readonly loose = new Map<string, Owner>();
  private readonly numbers = new Map<string, Owner>();
  private readonly first = new Map<string, Map<string, readonly [table: number, literal: string]>>();
  private readonly compiled = new Map<string, RegExp[]>();
  private readonly cjk = new Set<string>();
  private readonly base: number;

  constructor(options: { names?: string[]; base?: number } = {}) {
    this.base = options.base ?? 0;
    for (const name of options.names ?? configuredNames()) this.learn("name", name);
  }

  private placeholder(kind: string, value: string): string {
    const normalized = normal(kind, value);
    const key = `${kind}\u0000${normalized}`;
    let found = this.seen.get(key);
    if (found === undefined) {
      const count = (this.counts[kind] ?? 0) + 1;
      this.counts[kind] = count;
      found = `<${kind}-${this.base + count}>`;
      this.seen.set(key, found);
      this.origin.set(found, [kind, normalized]);
    }
    return found;
  }

  digests(key: Buffer, used: Iterable<string>): Record<string, string> {
    const found = [...new Set(used)].filter((p) => this.origin.has(p)).sort();
    return Object.fromEntries(found.map((p) => [p, digest(key, ...(this.origin.get(p) as Owner))]));
  }

  private ownerOf(value: string): Owner | undefined {
    return this.exact.get(value) ?? this.loose.get(value.toLowerCase()) ?? this.numbers.get(value);
  }

  private bind(value: string, owner: Owner): void {
    if (isDigits(value)) {
      const shortOk = SHORT_NUMBER_KINDS.has(owner[0]) && value.length >= 4;
      if ((value.length >= 6 || shortOk) && !this.numbers.has(value)) {
        this.numbers.set(value, owner);
        this.index(value, 2);
      }
    } else if (owner[0] === "name" || value.length <= 3) {
      const lower = value.toLowerCase();
      for (const variant of new Set([value, titled(value), value.toUpperCase()])) {
        if (this.exact.has(variant)) continue;
        this.exact.set(variant, owner);
        this.index(variant, CJK.test(variant) ? 4 : isLower(variant) && variant.length >= 4 ? 3 : 0);
      }
      if (owner[0] === "name" && value.length >= 4 && !this.exact.has(lower)) {
        this.exact.set(lower, owner);
        this.index(lower, 3);
      }
    } else if (!this.loose.has(value.toLowerCase())) {
      this.loose.set(value.toLowerCase(), owner);
      this.index(value.toLowerCase(), 1);
    }
  }

  private remember(kind: string, value: string): Owner {
    const trimmed = value.trim();
    const owner = this.ownerOf(trimmed) ?? ([kind, trimmed] as const);
    if (trimmed.length >= 2) this.bind(trimmed, owner);
    return owner;
  }

  private learn(kind: string, value: string): string {
    const core = value.trim();
    if (core && core !== value) {
      const start = value.indexOf(core);
      return value.slice(0, start) + this.learn(kind, core) + value.slice(start + core.length);
    }
    if (WHOLE_PLACEHOLDER.test(core)) return value;
    if (kind === "name") {
      const parts = nameParts(value.replace(PLACEHOLDERS, " "));
      if (parts.length > 0) {
        for (const part of parts) this.bind(part, this.ownerOf(part) ?? ["name", part]);
        return this.literals(value);
      }
      if (PLACEHOLDER.test(value)) return value;
    }
    return this.placeholder(...this.remember(kind, value));
  }

  private index(value: string, table: number): void {
    if (table === 4) {
      this.cjk.add(value);
      return;
    }
    const head = value.match(WORD)?.[0]?.toLowerCase();
    if (head === undefined) return;
    const bucket = this.first.get(head) ?? new Map<string, readonly [number, string]>();
    bucket.set(`${table}\u0000${value}`, [table, value]);
    this.first.set(head, bucket);
  }

  private patterns(text: string): RegExp[] {
    const found = new Map<string, readonly [number, string]>();
    for (const word of new Set((text.match(WORD) ?? []).map((w) => w.toLowerCase()))) {
      for (const [id, entry] of this.first.get(word) ?? []) found.set(id, entry);
    }
    if (this.cjk.size > 0 && CJK.test(text)) for (const value of this.cjk) found.set(`4\u0000${value}`, [4, value]);
    if (found.size === 0) return [];
    const ids = [...found.keys()].sort();
    const cacheKey = ids.join("\u0001");
    const cached = this.compiled.get(cacheKey);
    if (cached) return cached;
    const before = R`(?<![^\W_])`;
    const after = R`(?![^\W_])`;
    const tables: [number, string, string, string][] = [
      [0, "g", before, after],
      [1, "gi", before, after],
      [2, "g", R`(?<![\d$.])(?<!\d-)`, R`(?!\d|[.,]\d|-\d)`],
      [3, "g", R`(?<![\w?&.])(?<!\w-)`, R`(?![\w=/]|-\w)`],
      [4, "g", "", ""]
    ];
    const made: RegExp[] = [];
    for (const [table, flags, start, end] of tables) {
      const values = ids.map((id) => found.get(id) as readonly [number, string]).filter(([t]) => t === table);
      if (values.length === 0) continue;
      const joined = values
        .map(([, value]) => value)
        .sort((a, b) => b.length - a.length)
        .map(escaped)
        .join("|");
      made.push(new RegExp(`${translate(start)}(?:${joined})${translate(end)}`, `${flags}u`));
    }
    if (this.compiled.size > 4096) this.compiled.clear();
    this.compiled.set(cacheKey, made);
    return made;
  }

  private literals(text: string): string {
    if (this.first.size === 0 && this.cjk.size === 0) return text;
    return text
      .split(PLACEHOLDER_OR_EMAIL_SPLIT)
      .map((part) => {
        if (WHOLE_EMAIL.test(part)) {
          const owner = this.ownerOf(part);
          return owner ? this.placeholder(...owner) : part;
        }
        if (WHOLE_PLACEHOLDER.test(part)) return part;
        return this.patterns(part).reduce((done, pattern) => done.replace(pattern, (m: string) => this.swap(m)), part);
      })
      .join("");
  }

  label(value: string): string {
    const first = this.text(value);
    const spaced = first
      .split(PLACEHOLDER_SPLIT)
      .map((p) => (WHOLE_PLACEHOLDER.test(p) ? p : p.replace(/[-_]+/g, " ")))
      .join("");
    const done = this.text(spaced);
    let out = done !== spaced ? done : first;
    for (const match of out.matchAll(CAPITAL_RUN)) this.learn("name", match[0]);
    out = this.literals(out);
    return out
      .split(PLACEHOLDER_SPLIT)
      .map((part) => (WHOLE_PLACEHOLDER.test(part) ? part : part.replace(WORD, (word) => this.anyCaseName(word))))
      .join("");
  }

  private anyCaseName(word: string): string {
    const owner = word.length >= 4 ? this.exact.get(titled(word)) : undefined;
    return owner && owner[0] === "name" ? this.placeholder(...owner) : word;
  }

  private swap(match: string): string {
    const owner = this.ownerOf(match);
    return owner ? this.placeholder(...owner) : match;
  }

  text(input: string): string {
    if (!input) return input;
    let text = input.normalize("NFC");
    if (text.includes("=") && (text.includes("%") || text.includes("+"))) {
      text = text.replace(QUERY_VALUE, (whole: string, name: string, raw: string) => this.query(whole, name, raw));
    }
    for (const match of text.matchAll(DISPLAY_NAME)) this.learn("name", match[1] as string);
    text = this.literals(text);
    const all =
      (kind: string): Fill =>
      (m) =>
        this.learn(kind, m[0]);
    const second =
      (kind: string): Fill =>
      (m) =>
        (m[1] as string) + this.learn(kind, m[2] as string);
    const steps: [RegExp, Fill, number?][] = [
      [BEARER, (m) => `${m[1]} ${this.learn("secret", m[2] as string)}`],
      [KNOWN_TOKENS, all("secret")],
      [AWS_SECRET, (m) => this.aws(m[0])],
      [PASSWORD_TEXT, second("secret")],
      [SECRET_ASSIGN, second("secret"), 2],
      [SSR_DOCS, (m) => this.ssrDocs(m)],
      [URL_PASSWORD, second("secret")],
      [EMAIL, all("email")],
      [CARD, (m) => this.card(m[0])],
      [CODE, (m) => this.code(m), 2],
      [CODE_FIRST, (m) => this.learn("code", m[1] as string)],
      [CODE_ENTER, second("code"), 2],
      [SSN, all("id")],
      [EXPIRY_TEXT, second("card"), 2],
      [CVV_TEXT, second("code"), 2],
      [DOB_TEXT, second("id"), 2],
      [IBAN, (m) => (ibanOk(m[0]) ? this.learn("id", m[0]) : m[0])],
      [ID_TEXT, (m) => this.idText(m), 2],
      [ACCOUNT_TEXT, second("id"), 2],
      [NI_NUMBER, all("id")],
      [CARD, (m) => this.card(m[0])],
      [PO_BOX, all("address")],
      [ADDRESS, (m) => this.address(m[0])],
      [NO_TYPE_ADDRESS, (m) => this.address(m[0])],
      [LOWER_ADDRESS, (m) => this.address(m[0])],
      [EU_ADDRESS, all("address")],
      [JP_ADDRESS, all("address")],
      [UK_ADDRESS, (m) => this.address(m[0])],
      [IN_ADDRESS, all("address")]
    ];
    for (const [pattern, fill, value] of steps) text = substitute(pattern, fill, text, value ?? 0);
    if (text.includes("<address-")) text = substitute(ADDRESS_REMNANT, second("address"), text, 2);
    text = substitute(PHONE, (m) => this.phone(m), text);
    text = substitute(LOCAL_PHONE, second("phone"), text, 2);
    text = substitute(TOKEN, (m) => (secretLike(m[0]) ? this.learn("secret", m[0]) : m[0]), text);
    if (text.includes("<address-")) text = text.replace(HOUSE_PREFIX, "");
    if (text.includes("<name-")) {
      text = text.replace(INITIAL, (m: string) => this.learn("name", m.trimEnd()) + m.slice(m.trimEnd().length));
    }
    return text;
  }

  private address(text: string): string {
    let cut: number | undefined;
    for (let at = text.indexOf(","); at >= 0; at = text.indexOf(",", at + 1)) {
      UNIT_START.lastIndex = at;
      if (!UNIT_START.test(text)) {
        cut = at;
        break;
      }
    }
    if (cut === undefined) {
      const tail = CITY_STATE.exec(text);
      if (tail && tail.index > 0) cut = tail.index;
    }
    if (cut === undefined) return this.learn("address", text);
    const street = text.slice(0, cut);
    let rest = text.slice(cut);
    const zip = ZIP_END.exec(rest);
    if (zip) rest = rest.slice(0, zip.index) + this.learn("address", zip[0]);
    return this.learn("address", street) + rest;
  }

  private ssrDocs(match: RegExpExecArray): string {
    const [, head, passport, country, born, middle, surname, slash, given] = match as unknown as string[];
    return head! + this.learn("id", passport!) + country + this.learn("id", born!) + middle + this.learn("name", surname!) + slash + this.learn("name", given!);
  }

  private idText(match: RegExpExecArray): string {
    return digitCount(match[2] as string) >= 4 ? (match[1] as string) + this.learn("id", match[2] as string) : match[0];
  }

  private query(whole: string, name: string, raw: string): string {
    if (!raw.includes("%") && (!raw.includes("+") || raw.includes("@"))) return whole;
    const plus = raw.includes("+") && !raw.includes("@");
    const decoded = unquote(plus ? raw.replaceAll("+", " ") : raw);
    if (decoded.includes("%") || decoded.includes("=")) return whole;
    const done = this.text(decoded);
    if (done === decoded) return whole;
    const safe = [..."@:/,;$!*'()~+"].filter((c) => raw.includes(c) && !(plus && c === "+")).join("");
    return name + quote(done, safe, plus);
  }

  private code(match: RegExpExecArray): string {
    if (NOT_CODE_BEFORE.test(match.input.slice(Math.max(0, match.index - 16), match.index))) return match[0];
    return (match[1] as string) + this.learn("code", match[2] as string);
  }

  private aws(value: string): string {
    const mixed = value !== value.toLowerCase() && value !== value.toUpperCase();
    return mixed && !value.startsWith("/") ? this.learn("secret", value) : value;
  }

  private phone(match: RegExpExecArray): string {
    const found = match[0];
    const digits = onlyDigits(found);
    if (isDigits(found) && NOT_PHONE_BEFORE.test(match.input.slice(Math.max(0, match.index - 40), match.index))) {
      return found;
    }
    return digits.length >= 10 && digits.length <= 15 ? this.learn("phone", found) : found;
  }

  private card(value: string): string {
    const digits = onlyDigits(value);
    const separated = digits !== value;
    const diners = digits.length === 14 && ["30", "36", "38", "39"].includes(digits.slice(0, 2));
    const fits = digits.length === 15 || digits.length === 16 || diners || (separated && digits.length >= 13 && digits.length <= 19);
    return fits && luhn(digits) ? this.learn("card", digits) : value;
  }

  private keyed(key: string, value: Json | undefined): string | null {
    if (!(typeof value === "string" || (typeof value === "number" && Number.isInteger(value))) || value === "") return null;
    const text = String(value);
    if (WHOLE_PLACEHOLDER.test(text.trim())) return text;
    const name = snake(key);
    let kind = kindOf(name);
    if (kind === null || (kind === "secret" && typeof value !== "string") || !shaped(kind, text, name)) return null;
    if (kind === "name" && WHOLE_EMAIL.test(text.trim())) kind = "email";
    if (kind === "secret") {
      const scheme = /^([\p{L}\p{N}_]+)\s+(\S+)$/u.exec(text.trim());
      if (scheme) return `${scheme[1]} ${this.learn("secret", scheme[2] as string)}`;
    }
    if (kind === "name" && LOGIN_KEYS.test(name) && !PLACEHOLDER.test(text) && !/\s/u.test(text.trim())) {
      this.learn("name", text);
      return this.placeholder(...this.remember("name", text));
    }
    if (kind !== "name" && PLACEHOLDER.test(this.literals(text))) return this.leftovers(kind, this.text(text));
    return this.learn(kind, text);
  }

  private leftovers(kind: string, text: string): string {
    return text
      .split(PLACEHOLDER_SPLIT)
      .map((part) => {
        const core = part.replace(/^[ ,;:/#\-_.\n\t]+|[ ,;:/#\-_.\n\t]+$/g, "");
        if (WHOLE_PLACEHOLDER.test(part) || !core) return part;
        const raw = kind === "address" ? /\p{Nd}/u.test(core) && /[A-Za-z]{2}/.test(core) : LEFTOVER.test(core);
        return raw ? part.replace(core, () => this.learn(kind, core)) : part;
      })
      .join("");
  }

  private person(record: JsonObject, parent: string): void {
    const keys = new Map(Object.entries(record).map(([k, v]) => [snake(k), v]));
    const name = keys.get("name");
    const underPeople = kindOf(snake(parent)) === "name";
    const byKeys = BUSINESS_KEYS.some((k) => keys.has(k)) && !underPeople;
    const business = byKeys || (typeof name === "string" && BUSINESS_NAME.test(name));
    const personal = underPeople || [...keys.keys()].some((k) => PERSON_KEYS.some((p) => p.test(k)));
    if (underPeople && !business) {
      for (const key of PART_KEYS) {
        const part = keys.get(key);
        if (typeof part === "string" && shaped("name", part, `${key}_name`)) this.learn("name", part);
      }
    }
    if (typeof name === "string" && name && personal && !business && shaped("name", name, "name")) this.learn("name", name);
    if (!MESSAGE_KEYS.some((k) => keys.has(k))) return;
    for (const key of ["to", "cc", "bcc", "from", "reply_to"]) {
      for (const who of this.addressees(keys.get(key))) {
        if (WHOLE_EMAIL.test(who)) this.learn("email", who);
        else if (shaped("name", who, "name")) this.learn("name", who);
      }
    }
  }

  private addressees(value: Json | undefined): string[] {
    return (Array.isArray(value) ? value : [value])
      .filter((i): i is string => typeof i === "string")
      .map((i) => i.trim())
      .filter((i) => i && !WHOLE_PLACEHOLDER.test(i));
  }

  value(value: Json, key = "", depth = 0): Json {
    if (depth > MAX_DEPTH) return TOO_DEEP;
    if (key) {
      const replaced = this.keyed(key, value);
      if (replaced !== null) return replaced;
    }
    if (typeof value === "string") return this.text(value);
    if (typeof value === "number" && Number.isInteger(value)) {
      const digits = String(Math.abs(value));
      return digits.length >= 15 && digits.length <= 16 && luhn(digits) ? this.learn("card", String(value)) : value;
    }
    if (Array.isArray(value)) return value.map((item) => this.value(item, key, depth + 1));
    if (value !== null && typeof value === "object") {
      this.person(value, key);
      for (const [k, v] of Object.entries(value)) this.keyed(k, v);
      const house = this.houseKeys(value);
      const fixed = this.fixedKeys(value, key);
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [
          this.key(k),
          house.has(k) || fixed.has(k) ? this.learn(fixed.get(k) ?? "address", String(v)) : this.value(v, k, depth + 1)
        ])
      );
    }
    return value;
  }

  private key(key: string): string {
    return IDENTIFIER.test(key) ? key : this.text(key);
  }

  private fixedKeys(record: JsonObject, parent: string): Map<string, string> {
    const keys = new Map(Object.keys(record).map((k) => [snake(k), k]));
    const fixed = new Map<string, string>();
    const pass = keys.get("pass");
    if (pass !== undefined && LOGIN_SIBLINGS.some((k) => keys.has(k)) && typeof record[pass] === "string") {
      fixed.set(pass, "secret");
    }
    const scalar = (raw: Json | undefined): raw is string | number => typeof raw === "string" || (typeof raw === "number" && Number.isInteger(raw));
    const loyalty = LOYALTY_PARENTS.test(snake(parent));
    if (loyalty) {
      for (const [key, raw] of Object.entries(record)) {
        if (scalar(raw) && onlyDigits(String(raw)).length >= 6) fixed.set(key, "id");
      }
    }
    if (loyalty || DOCUMENT_PARENTS.test(snake(parent))) {
      for (const field of DOCUMENT_FIELDS) {
        const key = keys.get(field);
        const raw = key === undefined ? undefined : record[key];
        if (key !== undefined && scalar(raw) && shaped("id", String(raw), "id")) fixed.set(key, "id");
      }
    }
    return fixed;
  }

  private houseKeys(record: JsonObject): Set<string> {
    if (!Object.keys(record).some((k) => STREET_KEYS.test(snake(k)))) return new Set();
    return new Set(
      Object.entries(record)
        .filter(
          ([k, v]) =>
            HOUSE_KEYS.test(snake(k)) &&
            (typeof v === "string" || (typeof v === "number" && Number.isInteger(v))) &&
            /^\d{1,6}(?:-\d{1,6})?[A-Za-z]?$/.test(String(v).trim())
        )
        .map(([k]) => k)
    );
  }
}

export function placeholdersIn(text: string): string[] {
  return text.match(PLACEHOLDERS) ?? [];
}

export function flatten(document: Json): string {
  const parts: string[] = [];
  const walk = (node: Json): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node !== null && typeof node === "object") {
      for (const [key, item] of Object.entries(node)) {
        parts.push(key);
        walk(item);
      }
    } else if (node !== null) parts.push(String(node));
  };
  walk(document);
  return parts.join("\n");
}
