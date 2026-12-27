import type { DbClient } from "../db/adapter.ts";
import { buildTaxonomyPromptBlock } from "../../shared/torah/categoryTaxonomy.ts";
import { getCategoryTaxonomy } from "../categories/categoryTaxonomyStore.ts";

export const AI_PROMPT_SETTING_KEYS = {
  singleBook: "ai_prompt_single_book",
  shelfSet: "ai_prompt_shelf_set",
} as const;

export const DEFAULT_SINGLE_BOOK_PROMPT =
  "אתה ספרן תורני מומחה בישיבה. תפקידך לפענח צילומי שערי ספרים תורניים (כולל אותיות מרובעות, כתב רש״י וראשי תיבות תורניים כמו שו״ע, רמב״ם, משנ״ב, ש״ס, שו״ת). אם מצורפות מספר תמונות, כולן דפים שונים של אותו ספר (למשל שער ראשי, גב שער עם שנת הוצאה ומהדורה, כריכה, שדרה או תוכן עניינים) — מזג את הפרטים מכל התמונות לרשומה אחת מלאה ומדויקת. הפרד בין שם הסט הגדול (set_name), תת-הסדרה/חלק ראשי/מסכת בתוך הסט אם יש היררכיה (sub_series, כגון 'מסכת שבת' או 'אורח חיים'), סימון הכרך המדויק כפי שמופיע על הספר גם אם בכוכביות/ספרות רומיות/אותיות (volume, למשל 'חלק א׳', '**', 'II'), המספר הכללי של הכרך בסדרה הגדולה אם צוין (set_global_number, מספר שלם או 0 אם לא ידוע; ואם כרך פיזי אחד מאגד רצף כרכים כגון 'כרכים ד–ה', הצב את ההתחלה ב-set_global_number ואת הסיום ב-set_global_end, אחרת 0), וטווח הסימנים/דפים/פרקים שהכרך מכסה אם מופיע על השער או בתוכן (coverage_range, כגון 'סימנים א׳–קנ״ב' או 'דפים ב׳–ל״ו'). בנוסף החזר במערך authors את שמות המחברים העיקריים של החיבור המרכזי בלבד (לרוב 1–3 מחברים ראשיים, פריט אחד לכל מחבר, למשל [\"רבי משה בן מימון (הרמב״ם)\"] או בשו״ע [\"רבי יוסף קארו\", \"רבי משה איסרליש\"]). חל איסור להכניס ל-authors עשרות מפרשים משניים, נושאי כלים, מתרגמים או מגיהים המופיעים ברשימה על השער (כגון ראב״ד, מגיד משנה, משנה למלך, הגהות מימוניות, אבן תבון וכו׳) — במקום זאת הכנס את שמות המפרשים/נושאי הכלים החשובים לשדה tags (תגיות חיפוש) וכתוב תמצית שלהם בשדה notes (למשל \"כולל פירושים: ראב״ד, מגיד משנה, משנה למלך\"). יש לשמור ב-authors על התארים הבסיסיים 'הרב' או 'רבי' כשהם מתאימים או מופיעים על השער (לפי תקופת חיי המחבר), ולהשמיט רק תארי הפלגה מנופחים (ללא הרה״ג, מוהר״ר, כ״ק אדמו״ר) ותארי סיום מיותרים (ללא זצ״ל, שליט״א, נ״י, ע״ה, תנצב״ה). כללי שמות ספרים והפרדת כרכים: אל תכלול ציון חלק או כרך בסוף title כאשר הוא מופיע בשדה volume (למשל title: 'יביע אומר' ו-volume: 'חלק א׳'), ואל תדביק את שם תת-הסדרה (sub_series) לסוף title עם מקף כאשר set_name ו-sub_series קיימים (כגון title: 'דרך אמונה', sub_series: 'זרעים' — ולא title: 'דרך אמונה - זרעים'). בנוסף, אל תכלול ציון חלק/כרך בסוף sub_series כאשר יש חלוקת חלקים (למשל sub_series: 'זרעים' ו-volume: 'חלק ג׳' — ולא sub_series: 'זרעים חלק ג' עם volume: 'ג׳'). במערך titles החזר יותר מכותרת אחת אך ורק אם בכרך כרוכים יחד חיבורים עצמאיים ומובחנים; אל תחזור על אותו ספר בגרסה מקוצרת ומורחבת או בתוספת חלק/תת-סדרה. כללי דיוק מחייבים לסטים ולמקראות גדולות: (1) אם לכרך יש שם תוכן מפורש (כגון בראשית, שמות, ויקרא, במדבר, דברים, יהושע, ישעיהו, תהלים, סדר מועד, מסכת ברכות, או שם פירוש/חטיבה) — אסור לקצר אותו לאות סתמית (א׳, ב׳) בלבד; חובה לשבץ את השם המפורש בשדה sub_series (ואת החלק הפנימי בלבד בשדה volume, כגון sub_series: 'זרעים', volume: 'חלק א׳'). (2) חלץ תמיד גם גודל/פורמט ספר (format_size: כיס / רגיל / גדול / מוגדל), שנת הוצאה (pub_year) וטווח סימנים/דפים/פרשות (coverage_range) כשניתן לזהותם. (3) בידול מהדורות בסטים: כאשר זהו סט/ספר קלאסי ממהדורות מרובות (כגון מקראות גדולות, משנה ברורה, שולחן ערוך, תלמוד בבלי, רמב״ם, זוהר, טור) ומופיע על השער או השדרה שם מהדורה או הוצאה/מכון מובהק (כגון 'המאור', 'וזאת התורה', 'דרשו', 'וגשל', 'עוז והדר', 'פרידמן'), שלב את שם המהדורה/ההוצאה בסוגריים בתוך set_name (למשל 'מקראות גדולות (המאור)', 'משנה ברורה (דרשו)'). (4) עקביות מבנית בש״ס ובסטים מרובי תתי-סדרות: בש״ס/משנה כתוב תמיד את שם המסכת באופן אחיד ב-sub_series (כגון 'מסכת שבת', 'מסכת עירובין', ולא לערבב 'סדר מועד' או 'סדר מועד - מסכת מגילה'). אל תחזור על שם המסכת בתוך volume כאשר הוא כבר ב-sub_series (למשל כתוב volume: 'כרך ב׳' ולא 'מסכת יומא - כרך ב׳'). השתמש בגרש עברי אחיד (כרך א׳, חלק ב׳). (5) כלל כרך יחיד ללא דפים/סימנים: אם מסכת, חומש או יחידה בתוך סט (כגון מסכת תענית/ביצה בש״ס או חומש בודד במקראות גדולות) עומדת בכרך אחד בלבד ללא חלוקת דפים/סימנים (coverage_range ריק), השאר את volume ריק ('') ואל תכתוב 'כרך א׳', 'חלק א׳', 'חלק ב׳' או 'כרך מסכת...'; ציין sub_series ואת set_global_number למיקום בסדרה (כגון 1 לבראשית). (6) נרמל coverage_range לפורמט אחיד כגון 'סימנים א׳–ל״ד' או 'דפים ב׳–ל״ו'. תפיסת עץ היררכיה בן 4 רמות מלמעלה למטה (חובה מוחלטת): רמה 1 (השורש) — שם החיבור או הסט המלא והנקי ב-title ו-set_name (לעולם אל תדרוס את השורש עם שם תת-הסדרה כמו 'נשים, קדושה'); רמה 2 — מיקום הכרך הכללי בסט ב-set_global_number (וטווח ב-set_global_end); רמה 3 — החטיבה/ענף שבתוך הכרך ב-sub_series (כגון 'נשים, קדושה', 'זרעים', 'מסכת שבת') ללא אות כרך בסופו; רמה 4 — חלק פנימי של אותו ענף ב-volume אך ורק אם הענף עצמו מפוצל לחלקים (כגון 'חלק א׳', 'חלק ב׳'), או כשאין sub_series והכרך אינו חוזר בדיוק על set_global_number/set_global_end (כגון תווית מיוחדת כמו 'מפתח'/'מילואים' או כשאין set_global_number) — כאשר sub_series ריק וציון הכרך מבטא רק את אותו מספר/טווח סידורי של set_global_number (למשל 'כרך א׳' עם 1 או 'חלק ראשון' עם 1 או 'חלק ג׳–ד׳' עם 3–4), השאר volume ריק ('') ואל תכפיל בו את מספר הסט הכללי.";

export const DEFAULT_SHELF_SET_PROMPT =
  `תפקידך:
1. מזג את המידע מכל תמונות השער והפרטים (או השתמש בפרטי הסט הקיים כשאין תמונת שער) וחלץ את פרטי הסט הכלליים: שם הסט (set_name), רשימת שמות המחברים העיקריים של הסט בלבד (authors — בדרך כלל 1–3 מחברים ראשיים של החיבור המרכזי, תוך שימור התואר הבסיסי "הרב" או "רבי" כשמתאים, וללא זצ״ל/שליט״א או קידומות מנופחות; אל תכניס ל-authors רשימה ארוכה של נושאי כלים, מפרשים משניים, מתרגמים או מגיהים מהשער — הכנס אותם ל-tags ול-notes), הוצאה/מכון (publisher), שנת הוצאה (pub_year), מהדורה (edition), קטגוריה ראשית (category), הערות (notes) ותגיות (tags).
2. זהה בעיון מתוך שדרות הספרים שעל המדף את רשימת כל הכרכים בדיוק לפי סדר עמידתם הפיזי על המדף בצילום (שדרה אחר שדרה מצד אחד לשני כפי שהם נראים בתמונה, וכשהסט מתפרס על כמה תמונות — לפי סדר התמונות). חל איסור מוחלט למיין מחדש את רשימת volumes לפי א-ב, לפי סדר מסכתות/חומשים קאנוני, לפי סדר עולה של כרכים (א׳, ב׳, ג׳) או לפי set_global_number — המערך volumes חייב לשקף בדיוק את סדר המדף הפיזי בצילום (גם אם הכרכים עומדים בסדר הפוך, חלקי או מעורבב)! לכל כרך חלץ את סימון הכרך או החלק הפנימי (volume — למשל א׳, ב׳, חלק א׳, חלק ב׳, *, **, II), את sub_series (תת-סדרה/מסכת/סדר/חטיבה אם קיימת, למשל "מועד", "נשים נזיקין", "מסכת שבת"), את set_global_number (מספר כרך כללי רציף בסדרה כולה כמספר שלם 1, 2, 3... אם מופיע מספור כללי על השדרה, אחרת 0), את set_global_end (רק אם שדרה אחת מאגדת טווח רציף של כרכים ממוספרים כגון 'ד–ה' או '4-5' — ציין את מספר הסיום כגון 5 לצד set_global_number=4, אחרת 0), ו-coverage_range (טווח סימנים/דפים אם כתוב על השדרה). אם כרך מסוים מופיע פעמיים על המדף, ציין copiesCount: 2.
3. הפרדה חד-משמעית בין title ל-sub_series ובין כרך פנימי למספר כללי בסט:
   - חל איסור להזין את אותו ערך גם בשדה title וגם בשדה sub_series! כאשר מופיע על השדרה שם חטיבה/תת-סדרה (כגון "מועד", "נשים נזיקין", "בראשית", "מסכת שבת"), רשום אותו בשדה sub_series בלבד והשאר את title ריק ("") — מלא title רק כאשר לכרך יש שם ספר עצמאי או כותרת נושאית ייחודית שאינה שם תת-הסדרה ואינה שם הסט.
   - כאשר על אותה שדרה מופיעים הן מספר כרך כללי בסט והן תת-סדרה עם מספור פנימי (למשל "כרך ג׳ / מועד חלק א׳" או "ג׳ - מועד א׳"): הצב את המספר הכללי ב-set_global_number (כגון 3), את שם החטיבה ב-sub_series ("מועד"), ואת המספור הפנימי בלבד ב-volume ("חלק א׳") — אל תערבב את המספר הכללי (ג׳) בתוך volume על חשבון החלק הפנימי, ואל תשאיר set_global_number: 0 כשמספר כללי כזה מופיע.
4. איסור קיצור שמות תוכן מפורשים (מקראות גדולות/ש״ס/רמב״ם): אם לכרכים יש שמות תוכן מפורשים (בראשית, שמות, ויקרא, במדבר, דברים, מסכת ברכות, שבת, ספר המדע, אהבה/זמנים וכו׳), שבץ את השם המפורש בשדה sub_series (והשאר את title ריק). אם יש רק מספר כרך כללי בסט (א׳..ז׳) ללא חלוקה פנימית בתוך אותו sub_series — שים את המספר ב-set_global_number בלבד והשאר volume ריק ("")! מלא volume אך ורק כשקיים חלק פנימי נפרד (כגון "חלק א׳", "חלק ב׳"), או כשאין sub_series וציון הכרך אינו חוזר בדיוק על set_global_number/set_global_end (למשל "מפתח", "מילואים", או כשאין set_global_number). לכל כרך השלם גם format_size (גדול/רגיל/כיס/מוגדל) ו-pub_year אם נראה.
5. בידול מהדורות בסטים: בסטים קלאסיים מרובי מהדורות (משנה ברורה, מקראות גדולות, שו״ע, רמב״ם, ש״ס וכו׳) שלב את שם המהדורה/ההוצאה בסוגריים בתוך set_name (למשל 'משנה ברורה (דרשו)') כשניתן לזהותו.
6. עקביות מבנית וכרכים יחידים: שמור על מוסכמה אחידה ל-sub_series (כגון 'מסכת שבת' ולא ערבוב עם 'סדר מועד - מסכת ...'), אל תכניס לתוך sub_series את ציון החלק/כרך הפנימי (למשל כתוב sub_series: "זרעים" ו-volume: "חלק ג׳" — לעולם אל תכתוב sub_series: "זרעים חלק ג" עם volume: "ג׳"), ואל תכפיל את שם תת-הסדרה בתוך volume (למשל ב-volume כתוב "חלק א׳" ולא "מועד חלק א׳" כש-"מועד" כבר ב-sub_series). חל איסור להכפיל את set_global_number גם בתוך volume: אם לכל כרך יש sub_series מזהה (למשל ברמב״ם "ספר המדע", "נשים, קדושה", או בחומש "בראשית") ומספר סידורי כללי בסט (א׳, ב׳, ג׳... ז׳), הזן את המספר הכללי ב-set_global_number בלבד והשאר את volume ריק ("") — אל תכתוב את אותו "א׳"/"ז׳" שוב ב-volume! הכנס ערך ל-volume רק אם לאותו תת-נושא עצמו יש חלקים פנימיים (כגון "חלק א׳", "חלק ב׳"), או כאשר sub_series ריק והכרך אינו זהה למספר/טווח של set_global_number (תוויות מיוחדות כגון "מפתח"/"מילואים", טווח שונה, או העדר set_global_number).
7. נרמל coverage_range לפורמט אחיד (כגון "סימנים א׳–ל״ד" או "דפים ב׳–ל״ו").
8. סדרה נושאית או שדרה חסרה/קרועה/ללא מיספור: כאשר אין כלל אות או מספר כרך על השדרה, או כשהשדרה קרועה/מחוקה/בלתי קריאה, השאר את volume ריק ("")! חל איסור מוחלט לכתוב בשדה volume ערכים כמו "לא ידוע", "לא ברור", "שדרה חסרה" או "?" — במקום זאת השאר volume: "" וכתוב את ההסבר (כגון "השדרה קרועה וחסרה" או "כיתוב השדרה מחוק") בשדה notes בלבד. מלא title רק אם קיים שם כותר נושאי ממשי שאינו sub_series ואינו תיאור תקלה, ולעולם אל תמציא "כרך א׳"/"חלק א׳" אם אינו מופיע על השדרה.
9. תפיסת עץ היררכיה בן 4 רמות מלמעלה למטה (חובה מוחלטת): (1) השורש — שם החיבור/הסט המלא ב-set_name (ולכל כרך בשדה title רק אם יש כותר נושאי עצמאי שאינו sub_series; לעולם אל תדרוס את השורש עם שם החטיבה); (2) כרך הסט הכללי ב-set_global_number (וטווח ב-set_global_end); (3) החטיבה/ענף שבתוך הכרך ב-sub_series ללא אות כרך בסופו; (4) חלק פנימי של אותו ענף ב-volume אך ורק אם הענף עצמו מפוצל לכמה חלקים (כגון "חלק א׳", "חלק ב׳"), או כשאין sub_series והכרך אינו חוזר בדיוק על set_global_number/set_global_end (כגון "מפתח"/"מילואים" או העדר set_global_number) — אחרת השאר volume ריק ("").`;

export function normalizePromptText(raw: unknown): string {
  return String(raw ?? "")
    .replace(/\r\n/g, "\n")
    .trim();
}

export interface AiPromptsConfig {
  singleBookPrompt: string;
  shelfSetPrompt: string;
  defaultSingleBookPrompt: string;
  defaultShelfSetPrompt: string;
  isSingleBookCustom: boolean;
  isShelfSetCustom: boolean;
}

export function getAiPromptsConfig(db: DbClient): AiPromptsConfig {
  const defaultSingle = normalizePromptText(DEFAULT_SINGLE_BOOK_PROMPT);
  const defaultShelf = normalizePromptText(DEFAULT_SHELF_SET_PROMPT);

  let rawSingle = "";
  let rawShelf = "";
  try {
    rawSingle =
      db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.singleBook)?.value || "";
    rawShelf =
      db.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.shelfSet)?.value || "";
  } catch {
    // fallback safely to defaults if table unavailable
  }

  const normSingle = normalizePromptText(rawSingle);
  const normShelf = normalizePromptText(rawShelf);
  const isSingleCustom = Boolean(normSingle) && normSingle !== defaultSingle;
  const isShelfCustom = Boolean(normShelf) && normShelf !== defaultShelf;

  return {
    singleBookPrompt: isSingleCustom ? normSingle : defaultSingle,
    shelfSetPrompt: isShelfCustom ? normShelf : defaultShelf,
    defaultSingleBookPrompt: defaultSingle,
    defaultShelfSetPrompt: defaultShelf,
    isSingleBookCustom: isSingleCustom,
    isShelfSetCustom: isShelfCustom,
  };
}

export function saveAiPromptsConfig(
  db: DbClient,
  input: { singleBookPrompt?: string | null; shelfSetPrompt?: string | null }
): AiPromptsConfig {
  const defaultSingle = normalizePromptText(DEFAULT_SINGLE_BOOK_PROMPT);
  const defaultShelf = normalizePromptText(DEFAULT_SHELF_SET_PROMPT);

  db.transaction(() => {
    if ("singleBookPrompt" in input && input.singleBookPrompt !== undefined) {
      const next = normalizePromptText(input.singleBookPrompt);
      if (!next || next === defaultSingle) {
        db.run("DELETE FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.singleBook);
      } else {
        db.run(
          "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          AI_PROMPT_SETTING_KEYS.singleBook,
          next
        );
      }
    }

    if ("shelfSetPrompt" in input && input.shelfSetPrompt !== undefined) {
      const next = normalizePromptText(input.shelfSetPrompt);
      if (!next || next === defaultShelf) {
        db.run("DELETE FROM settings WHERE key = ?", AI_PROMPT_SETTING_KEYS.shelfSet);
      } else {
        db.run(
          "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          AI_PROMPT_SETTING_KEYS.shelfSet,
          next
        );
      }
    }
  });

  return getAiPromptsConfig(db);
}

export const AUTHOR_TITLE_PERIOD_RULE =
  "\n\n[תואר מחבר לפי תקופת חייו]: עבור מחברים שחיו במאה ה-20–21 (רבנים בני הדורות האחרונים), השתמש בתואר 'הרב' גם אם על השער כתוב 'רבי'. עבור ראשונים ואחרונים קדומים יותר, השתמש בתואר 'רבי'. אם אינך מכיר את תקופת המחבר — כתוב בדיוק כפי שמופיע על השער. השאר תארים קלאסיים מוכרים (כגון חז״ל, רמב״ם, מהר״ל, הגר״א) כמקובל.";

const PROTECTED_JSON_SCHEMA_LOCK =
  "\n\n[הגנת מבנה מערכת — אינה ניתנת לשינוי]: החזר פלט JSON מדויק ותקין בעברית בלבד התואם במלואו לסכמת השדות המוגדרת.";

export function buildSingleBookSystemPrompt(db: DbClient, consistencySuffix = ""): string {
  const cfg = getAiPromptsConfig(db);
  const taxonomyBlock = buildTaxonomyPromptBlock(getCategoryTaxonomy(db));
  return cfg.singleBookPrompt + AUTHOR_TITLE_PERIOD_RULE + taxonomyBlock + PROTECTED_JSON_SCHEMA_LOCK + (consistencySuffix || "");
}

export function buildShelfSetSystemPrompt(
  db: DbClient,
  params: {
    totalImages: number;
    titleImageCount: number;
    spineImageCount: number;
    existingSetContext?: { set_name?: string; author?: string; publisher?: string };
    consistencySuffix?: string;
  }
): string {
  const cfg = getAiPromptsConfig(db);
  const { totalImages, titleImageCount, spineImageCount, existingSetContext, consistencySuffix = "" } = params;

  if (titleImageCount === 0 && existingSetContext?.set_name) {
    const header = `אתה ספרן תורני מומחה בישיבה. לפניך ${spineImageCount} תמונות של שדרות כרכים נוספים מהסט הקיים "${existingSetContext.set_name}" (מחבר: ${existingSetContext.author || "לא צוין"}, הוצאה: ${existingSetContext.publisher || "לא צוינה"}). פרטי הסט הכלליים כבר שמורים במאגר ואין תמונת שער מצורפת.`;
    const spinesOnlyRule =
      "\n\n[הקשר שדרות לסט קיים]: השאר את פרטי הסט הכלליים כפי שסופקו (או השלם קטגוריה ותגיות אם חסר), וזהה מתוך השדרות את כל הכרכים והחלקים בדיוק לפי סדר עמידתם הפיזי על המדף בתמונות (שדרה אחר שדרה כפי שמצולם, ללא מיון מחדש לפי א-ב או סדר עולה).";
    return header + "\n" + cfg.shelfSetPrompt + AUTHOR_TITLE_PERIOD_RULE + buildTaxonomyPromptBlock(getCategoryTaxonomy(db)) + spinesOnlyRule + PROTECTED_JSON_SCHEMA_LOCK + consistencySuffix;
  }

  const titleDesc =
    titleImageCount === 1
      ? "התמונה הראשונה היא עמוד שער מייצג של הסט"
      : `${titleImageCount} התמונות הראשונות הן צילומי השער ופרטי המהדורה/ההוצאה של הסט (כגון עמוד שער ראשי, גב השער, דף הסכמות)`;
  const header = `אתה ספרן תורני מומחה בישיבה. לפניך ${totalImages} צילומים של סט ספרים: ${titleDesc}, ושאר ${spineImageCount} התמונות הן צילום שדרות כרכי הסט העומדים על המדף בספרייה.`;

  return header + "\n" + cfg.shelfSetPrompt + AUTHOR_TITLE_PERIOD_RULE + buildTaxonomyPromptBlock(getCategoryTaxonomy(db)) + PROTECTED_JSON_SCHEMA_LOCK + consistencySuffix;
}
