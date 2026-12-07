/**
 * Semantic TR (eBA Real) <-> RU (1C ZUP Official) Job Title / Profession Matcher
 *
 * Compares job roles by semantic profession/trade family rather than literal text,
 * so "Kaynakci" <-> "Электрогазосварщик" / "Электросварщик ручной сварки" = MATCH,
 * whereas "Kaynakci" <-> "Сторож" / "Арматурщик" / "Бетонщик" = MISMATCH (inspection/fine risk).
 */

export type RoleMatchStatus = 'MATCH' | 'RELATED' | 'MISMATCH' | 'MISSING';

export interface RoleComparisonResult {
  status: RoleMatchStatus;
  realFamilyLabelTr: string;
  realFamilyLabelRu: string;
  officialFamilyLabelTr: string;
  officialFamilyLabelRu: string;
  reasonTr: string;
  reasonRu: string;
}

interface RoleFamily {
  id: string;
  labelTr: string;
  labelRu: string;
  /** Keywords matched against normalized Turkish/Latin role text (eBA Real) */
  trPatterns: RegExp[];
  /** Keywords matched against normalized Russian/Cyrillic role text (1C ZUP) */
  ruPatterns: RegExp[];
  /** Other family IDs considered legally/functionally compatible (RELATED) */
  compatibleWith?: string[];
}

export function normalizeForRoleMatch(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/İ/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/ё/g, 'е')
    .replace(/[().,/_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ROLE_FAMILIES: RoleFamily[] = [
  {
    id: 'WELDING',
    labelTr: 'Kaynak',
    labelRu: 'Сварка',
    trPatterns: [/\bkaynak/, /\bpunta/, /\bargon/, /\btig\b/, /\bmig\b/, /\bweld/, /\bgaz\s*kesim/, /\bkesimci/],
    ruPatterns: [/сварщик/, /электрогазосвар/, /электросвар/, /газорезчик/, /резчик\s+металл/],
  },
  {
    id: 'PIPING',
    labelTr: 'Boru & Mekanik Montaj',
    labelRu: 'Монтаж трубопроводов',
    trPatterns: [
      /\bboru/,
      /\btesisat/,
      /\bmekanik\s*montaj/,
      /\bmekanik\s*ekip/,
      /\bmekanik\s*usta/,
      /\bmekanik\s*formen/,
      /\bekipman\s*montaj/,
      /\bhidrolik/,
      /\bflans/,
      /\bvalf/,
      /\bpipe/,
      /\bfitter/,
      /\bsihhi/,
      /\byangin\s*tesisat/,
      /\bhvac/,
    ],
    ruPatterns: [
      /трубопровод/,
      /сантехник/,
      /технологического\s+оборудован/,
      /санитарно\s*техническ/,
      /слесарь\s*монтажник/,
      /слесарь\s*ремонтник/,
      /слесарь\s*механик/,
      /монтажник\s+систем\s+вентиляц/,
      /вентиляц/,
    ],
    compatibleWith: ['STEEL_STRUCTURE'],
  },
  {
    id: 'STEEL_STRUCTURE',
    labelTr: 'Çelik & Yapı Montaj',
    labelRu: 'Монтаж конструкций',
    trPatterns: [
      /\bcelik/,
      /\bkonstruksiyon/,
      /\byapi\s*montaj/,
      /\bprefabrik/,
      /\bpanel\s*montaj/,
      /\bceph[ea]/,
      /\bcladding/,
      /\brigger/,
      /\bsapanci/,
    ],
    ruPatterns: [
      /стальных\s+и\s+железобетонных/,
      /металлоконструкц/,
      /железобетонных\s+конструкц/,
      /конструкц/,
      /стропальщик/,
    ],
    compatibleWith: ['PIPING', 'SCAFFOLDING'],
  },
  {
    id: 'SCAFFOLDING',
    labelTr: 'İskele Montaj',
    labelRu: 'Монтаж лесов',
    trPatterns: [/\biskele/, /\bscaffold/],
    ruPatterns: [/строительных\s+лесов/, /лесов/],
    compatibleWith: ['STEEL_STRUCTURE'],
  },
  {
    id: 'ELECTRICAL',
    labelTr: 'Elektrik & Enstrüman',
    labelRu: 'Электрика и КИПиА',
    trPatterns: [
      /\belektrik/,
      /\benstruman/,
      /\botomasyon/,
      /\bkablo/,
      /\btrafo/,
      /\bpano/,
      /\belektronik/,
      /\benerji\s*teknik/,
      /\be&i\b/,
      /\bki?pi?a\b/,
    ],
    ruPatterns: [/электрик/, /электромонтажник/, /электромонтер/, /кипиа/, /приборист/, /энергетик/, /электромеханик/],
  },
  {
    id: 'INSULATION',
    labelTr: 'İzolasyon & Sac Kaplama',
    labelRu: 'Изоляция и жестяные работы',
    trPatterns: [/\bizolasyon/, /\bsac\s*montaj/, /\bsac\s*kaplama/, /\bsac\s*imalat/, /\byalitim/, /\btenekeci/],
    ruPatterns: [/изолировщик/, /термоизоляц/, /теплоизоляц/, /жестянщик/, /гидроизоляц/],
  },
  {
    id: 'PAINTING',
    labelTr: 'Boya & Kumlama',
    labelRu: 'Малярные и пескоструйные работы',
    trPatterns: [/\bboya/, /\bkumlama/, /\braspaci/, /\bkaplama\s*ustasi/, /\bsandblast/, /\bpainter/],
    ruPatterns: [/маляр/, /пескоструйщик/, /окрас/, /штукатур/],
  },
  {
    id: 'REBAR',
    labelTr: 'Demirci (Armatür)',
    labelRu: 'Арматурщик',
    trPatterns: [/\bdemirci/, /\bdemir\s*bagla/, /\barmatur/, /\bsteel\s*fixer/],
    ruPatterns: [/арматурщик/],
    compatibleWith: ['CONCRETE', 'FORMWORK'],
  },
  {
    id: 'FORMWORK',
    labelTr: 'Kalıpçı & Marangoz',
    labelRu: 'Опалубщик / Плотник',
    trPatterns: [/\bkalipci/, /\bkalip\b/, /\bmarangoz/, /\bdogramaci/, /\bcarpenter/],
    ruPatterns: [/опалубщик/, /плотник/, /столяр/],
    compatibleWith: ['CONCRETE', 'REBAR'],
  },
  {
    id: 'CONCRETE',
    labelTr: 'Beton & Duvar / İnşaat',
    labelRu: 'Бетонщик / Каменщик',
    trPatterns: [/\bbeton/, /\bduvar/, /\bsivaci/, /\bseramik/, /\bfayans/, /\balci/, /\binsaat\s*ustasi/, /\bmason/],
    ruPatterns: [/бетонщик/, /каменщик/, /плиточник/, /облицовщик/, /отделочник/],
    compatibleWith: ['REBAR', 'FORMWORK'],
  },
  {
    id: 'DRIVER',
    labelTr: 'Şoför & Ulaşım',
    labelRu: 'Водитель',
    trPatterns: [/\bsofor/, /\bsurucu/, /\bdriver/, /\bkamyon/, /\botobus/, /\bminibus/, /\bservis\s*sofor/],
    ruPatterns: [/водитель/, /шофер/],
    compatibleWith: ['CRANE_OPERATOR'],
  },
  {
    id: 'CRANE_OPERATOR',
    labelTr: 'Vinç & İş Makinesi Operatörü',
    labelRu: 'Машинист / Оператор техники',
    trPatterns: [
      /\bvinc/,
      /\boperator/,
      /\bforklift/,
      /\bmanlift/,
      /\bekskavator/,
      /\bkepce/,
      /\bdozer/,
      /\bgreyder/,
      /\bloder/,
      /\bmakine\s*op/,
      /\bcrane/,
    ],
    ruPatterns: [/машинист/, /крановщик/, /тракторист/, /водитель\s+погрузчик/, /оператор\s+техник/, /оператор/],
    compatibleWith: ['DRIVER'],
  },
  {
    id: 'MECHANIC_MAINT',
    labelTr: 'Tamirci & Bakım / Makine',
    labelRu: 'Механик / Автослесарь / Ремонт',
    trPatterns: [/\btamir/, /\bbakim/, /\bmakine\s*teknis/, /\botomotiv/, /\bmotor\s*usta/, /\bjen[ae]rator/, /\bkompresor/, /\btornaci/, /\bfrezeci/],
    ruPatterns: [/механик/, /автослесарь/, /моторист/, /токарь/, /фрезеровщик/, /наладчик/, /ремонт/],
  },
  {
    id: 'GENERAL_LABOR',
    labelTr: 'Düz İşçi / Yardımcı İşçi',
    labelRu: 'Подсобный / Разнорабочий',
    trPatterns: [/\bduz\s*isci/, /\byardimci\s*isci/, /\bgenel\s*isci/, /\bhamal/, /\btasiyici/, /\bsaha\s*iscisi/, /\bkamp\s*iscisi/, /\bhelper/, /\blabor/],
    ruPatterns: [/подсобный\s+рабочий/, /разнорабочий/, /грузчик/, /рабочий\s+по\s+обслуживанию/],
  },
  {
    id: 'CLEANING_CAMP',
    labelTr: 'Temizlik & Kamp / Çaycı',
    labelRu: 'Уборка и обслуживание',
    trPatterns: [/\btemizlik/, /\bcayci/, /\bcamasir/, /\blojman/, /\bkat\s*gorev/, /\bcleaner/, /\bhousekeep/],
    ruPatterns: [/уборщик/, /уборщица/, /горничн/, /прачк/, /дворник/, /комендант/],
    compatibleWith: ['KITCHEN'],
  },
  {
    id: 'KITCHEN',
    labelTr: 'Aşçı & Mutfak',
    labelRu: 'Повар / Кухня',
    trPatterns: [/\basci/, /\bmutfak/, /\bbulasik/, /\bgarson/, /\byemekhane/, /\bfirinci/, /\bkasap/, /\bcook/, /\bchef/],
    ruPatterns: [/повар/, /кухонн/, /пекарь/, /кондитер/, /мойщик\s+посуд/, /официант/, /заведующий\s+столов/],
    compatibleWith: ['CLEANING_CAMP'],
  },
  {
    id: 'SECURITY',
    labelTr: 'Bekçi & Güvenlik',
    labelRu: 'Охрана / Сторож',
    trPatterns: [/\bbekci/, /\bguvenlik\s*gorev/, /\bguvenlik\s*personel/, /\bsecurity/, /\bkoruma/],
    ruPatterns: [/сторож/, /охранник/, /вахтер/, /контролер\s+кпп/],
  },
  {
    id: 'HSE',
    labelTr: 'İSG (İş Güvenliği)',
    labelRu: 'Охрана труда и ТБ',
    trPatterns: [/\bis\s*guvenlig/, /\bisg\b/, /\bhse\b/, /\bsafety/, /\bcevre\s*muhend/, /\bcevre\s*uzman/],
    ruPatterns: [/охране\s+труда/, /охраны\s+труда/, /технике\s+безопасности/, /промышленной\s+безопасности/, /эколог/, /пожарной\s+безопасности/],
  },
  {
    id: 'QC_NDT',
    labelTr: 'Kalite Kontrol & NDT',
    labelRu: 'Контроль качества / НК',
    trPatterns: [/\bkalite/, /\bqa\b/, /\bqc\b/, /\bndt\b/, /\btahribatsiz/, /\blaboratuvar/, /\btest\s*muhend/],
    ruPatterns: [/контролю\s+качества/, /качеств/, /дефектоскопист/, /лаборант/, /контролер\s+отк/],
  },
  {
    id: 'SURVEYOR',
    labelTr: 'Harita & Topoğraf',
    labelRu: 'Геодезист',
    trPatterns: [/\bharita/, /\btopograf/, /\bsurvey/, /\bolcum/],
    ruPatterns: [/геодезист/, /маркшейдер/],
  },
  {
    id: 'WAREHOUSE_LOGISTICS',
    labelTr: 'Ambar & Depo / Lojistik',
    labelRu: 'Склад и логистика',
    trPatterns: [/\bambar/, /\bdepo/, /\blojistik/, /\bsevkiyat/, /\bmalzeme/, /\bsatin\s*alma/, /\btedarik/, /\bstorekeep/, /\bprocurement/],
    ruPatterns: [/кладовщик/, /заведующий\s+склад/, /склад/, /логист/, /снабжен/, /закупк/, /товаровед/, /комплектовщик/],
  },
  {
    id: 'HR_ADMIN',
    labelTr: 'İK / Personel & İdari İşler',
    labelRu: 'Кадры и АХО',
    trPatterns: [/\bpersonel/, /\binsan\s*kaynak/, /\bik\b/, /\bpuantor/, /\bbordro/, /\bidari\s*isler/, /\bofis\s*gorev/, /\bsekreter/, /\basistan/, /\bvize/, /\bgocmen/],
    ruPatterns: [/по\s+кадрам/, /кадровик/, /табельщик/, /администратор/, /делопроизводитель/, /секретарь/, /офис\s*менеджер/, /ахо/, /миграцион/],
  },
  {
    id: 'FINANCE_ACC',
    labelTr: 'Muhasebe & Finans',
    labelRu: 'Бухгалтерия и финансы',
    trPatterns: [/\bmuhasebe/, /\bfinans/, /\bmali\s*isler/, /\bbutce/, /\bmaliyet/, /\bhakedis/, /\bcost\s*control/],
    ruPatterns: [/бухгалтер/, /экономист/, /финансист/, /сметчик/, /кассир/, /аудитор/],
  },
  {
    id: 'TRANSLATOR',
    labelTr: 'Tercüman',
    labelRu: 'Переводчик',
    trPatterns: [/\btercuman/, /\bcevirmen/, /\btranslator/],
    ruPatterns: [/переводчик/],
  },
  {
    id: 'MEDICAL',
    labelTr: 'Sağlık (Doktor / Hemşire)',
    labelRu: 'Медицинский персонал',
    trPatterns: [/\bdoktor/, /\bhekim/, /\bhemsire/, /\bsaglik/, /\bparamedik/, /\bmedic/],
    ruPatterns: [/врач/, /фельдшер/, /медсестр/, /медицинск/],
  },
  {
    id: 'IT',
    labelTr: 'Bilgi İşlem (IT)',
    labelRu: 'ИТ-специалист',
    trPatterns: [/\bbilgi\s*islem/, /\bit\s*uzman/, /\bit\s*destek/, /\bsistem\s*uzman/, /\byazilim/, /\bnetwork/],
    ruPatterns: [/программист/, /системный\s+администратор/, /информационн/, /ит\s*специалист/],
  },
  {
    id: 'ENGINEER',
    labelTr: 'Mühendis & Teknik Ofis (PTO)',
    labelRu: 'Инженер / ПТО',
    trPatterns: [/\bmuhendis/, /\bpto\b/, /\bteknik\s*ofis/, /\bplanlama/, /\bproje\s*kontrol/, /\bmimar/, /\btekniker/, /\bengineer/, /\bressam/, /\bcad\b/],
    ruPatterns: [/инженер/, /пто/, /архитектор/, /техник/, /проектировщик/, /конструктор/, /чертежник/],
  },
  {
    id: 'SUPERVISION',
    labelTr: 'Formen / Süpervizör / Ekipbaşı',
    labelRu: 'Прораб / Мастер / Бригадир',
    trPatterns: [/\bformen/, /\bsupervizor/, /\bekipbasi/, /\busta\s*basi/, /\bbas\s*usta/, /\bforeman/, /\bsupervisor/, /\bsaha\s*sorumlu/],
    ruPatterns: [/производитель\s+работ/, /прораб/, /мастер\s+строительных/, /\bмастер\b/, /бригадир/, /начальник\s+участк/],
  },
  {
    id: 'MANAGEMENT',
    labelTr: 'Yönetici / Müdür / Şef',
    labelRu: 'Руководитель / Начальник / Директор',
    trPatterns: [/\bmudur/, /\bdirektor/, /\bkoordinator/, /\bsef\b/, /\bsefi\b/, /\bmanager/, /\bdirector/, /\bhead\b/, /\byonetici/],
    ruPatterns: [/директор/, /руководитель/, /начальник/, /заместитель/, /менеджер/, /управляющий/],
    compatibleWith: ['ENGINEER', 'SUPERVISION'],
  },
];

const FAMILY_BY_ID = new Map(ROLE_FAMILIES.map((f) => [f.id, f]));

function detectFamilies(text: string): RoleFamily[] {
  const norm = normalizeForRoleMatch(text);
  if (!norm || norm === '-' || norm === '—') return [];
  const matched: RoleFamily[] = [];
  for (const fam of ROLE_FAMILIES) {
    if (fam.trPatterns.some((p) => p.test(norm)) || fam.ruPatterns.some((p) => p.test(norm))) {
      matched.push(fam);
    }
  }
  return matched;
}

/**
 * Checks if a role is a leadership/supervisory level (Formen, Ekipbaşı, Süpervizör, Usta, Прораб, Мастер)
 */
function isSupervisoryRole(norm: string): boolean {
  return (
    /\b(formen|supervizor|ekipbasi|ustabasi|usta|foreman|supervisor|sef|sefi|mudur|sorumlu)\b/.test(norm) ||
    /(прораб|производитель\s+работ|мастер|бригадир|начальник\s+участк)/.test(norm)
  );
}

/**
 * Compares an eBA Real role (usually Turkish) against a 1C ZUP Official role (usually Russian).
 */
export function compareRealAndOfficialRoles(
  realRoleRaw?: string | null,
  officialRoleRaw?: string | null
): RoleComparisonResult {
  const realNorm = normalizeForRoleMatch(realRoleRaw);
  const offNorm = normalizeForRoleMatch(officialRoleRaw);

  if (!offNorm || offNorm === '-' || offNorm === '—') {
    return {
      status: 'MISSING',
      realFamilyLabelTr: detectFamilies(realNorm)[0]?.labelTr || 'Diğer',
      realFamilyLabelRu: detectFamilies(realNorm)[0]?.labelRu || 'Другое',
      officialFamilyLabelTr: 'Boş',
      officialFamilyLabelRu: 'Пусто',
      reasonTr: '1C ZUP resmi görev alanı boş',
      reasonRu: 'Должность в 1С ЗУП не указана',
    };
  }

  // 1. Direct normalized text match (same language / identical spelling)
  if (realNorm && realNorm === offNorm) {
    const fam = detectFamilies(realNorm)[0];
    return {
      status: 'MATCH',
      realFamilyLabelTr: fam?.labelTr || 'Birebir',
      realFamilyLabelRu: fam?.labelRu || 'Точное совпадение',
      officialFamilyLabelTr: fam?.labelTr || 'Birebir',
      officialFamilyLabelRu: fam?.labelRu || 'Точное совпадение',
      reasonTr: 'Aynı görev (birebir eşleşme)',
      reasonRu: 'Полное совпадение должности',
    };
  }

  const realFamilies = detectFamilies(realNorm);
  const offFamilies = detectFamilies(offNorm);

  const primaryReal = realFamilies[0];
  const primaryOff = offFamilies[0];

  const realLabelTr = primaryReal?.labelTr || 'Tanımsız / Diğer';
  const realLabelRu = primaryReal?.labelRu || 'Прочее';
  const offLabelTr = primaryOff?.labelTr || 'Tanımsız / Diğer';
  const offLabelRu = primaryOff?.labelRu || 'Прочее';

  // 2. Direct semantic trade/profession family intersection (e.g. Kaynakci <-> Электрогазосварщик,
  //    Boru Ekipbasi <-> Монтажник трубопроводов, Boru Formeni <-> Прораб, PTO Muhendisi <-> Инженер ПТО)
  const sharedFamily = realFamilies.find((rf) => offFamilies.some((of) => of.id === rf.id));
  if (sharedFamily) {
    return {
      status: 'MATCH',
      realFamilyLabelTr: sharedFamily.labelTr,
      realFamilyLabelRu: sharedFamily.labelRu,
      officialFamilyLabelTr: sharedFamily.labelTr,
      officialFamilyLabelRu: sharedFamily.labelRu,
      reasonTr: `Uyumlu meslek grubu (${sharedFamily.labelTr})`,
      reasonRu: `Соответствует профилю (${sharedFamily.labelRu})`,
    };
  }

  // 3. Supervisory / Master / Foreman alignment:
  //    e.g. "Iskele Montaj Ustasi" / "Boru Ekipbasi" / "Boru Formeni" <-> "Мастер строительных и монтажных работ" / "Прораб"
  const realIsSup = isSupervisoryRole(realNorm);
  const offIsSup = offFamilies.some((f) => f.id === 'SUPERVISION') || isSupervisoryRole(offNorm);
  if (realIsSup && offIsSup) {
    return {
      status: 'MATCH',
      realFamilyLabelTr: primaryReal?.labelTr || 'Formen / Ekipbaşı',
      realFamilyLabelRu: primaryReal?.labelRu || 'Прораб / Мастер',
      officialFamilyLabelTr: 'Formen / Prolab / Master',
      officialFamilyLabelRu: 'Прораб / Мастер',
      reasonTr: 'Saha yönetim / ustabaşı ünvanı uyumlu',
      reasonRu: 'Соответствует должности мастера / прораба',
    };
  }

  // 4. Compatible / closely related construction trade families
  //    (e.g. Iskele Montaj <-> Монтажник стальных конструкций, Celik Montaj <-> Монтажник трубопроводов,
  //     Kalipci <-> Арматурщик / Бетонщик)
  for (const rf of realFamilies) {
    for (const ofam of offFamilies) {
      if (
        rf.compatibleWith?.includes(ofam.id) ||
        ofam.compatibleWith?.includes(rf.id)
      ) {
        return {
          status: 'RELATED',
          realFamilyLabelTr: rf.labelTr,
          realFamilyLabelRu: rf.labelRu,
          officialFamilyLabelTr: ofam.labelTr,
          officialFamilyLabelRu: ofam.labelRu,
          reasonTr: `Yakın meslek (${rf.labelTr} ↔ ${ofam.labelTr})`,
          reasonRu: `Смежный профиль (${rf.labelRu} ↔ ${ofam.labelRu})`,
        };
      }
    }
  }

  // 5. Generic 1C ZUP "Специалист" matched with any specialist/admin/warehouse/HR/engineer role in eBA
  if (/\bспециалист\b/.test(offNorm) && /\b(uzman|memur|sorumlu|koordinat|muhendis|planlama)\b/.test(realNorm)) {
    return {
      status: 'MATCH',
      realFamilyLabelTr: realLabelTr,
      realFamilyLabelRu: realLabelRu,
      officialFamilyLabelTr: 'Uzman (Специалист)',
      officialFamilyLabelRu: 'Специалист',
      reasonTr: 'Uzman kadrosu uyumlu',
      reasonRu: 'Соответствует должности специалиста',
    };
  }

  // 6. Otherwise: Genuine profession mismatch (inspection / fine risk!)
  return {
    status: 'MISMATCH',
    realFamilyLabelTr: realLabelTr,
    realFamilyLabelRu: realLabelRu,
    officialFamilyLabelTr: offLabelTr,
    officialFamilyLabelRu: offLabelRu,
    reasonTr:
      primaryReal && primaryOff
        ? `Farklı meslek! Real: ${primaryReal.labelTr} ≠ Resmi: ${primaryOff.labelTr}`
        : 'Real ve Resmi görev uyuşmuyor (kontrol gerekli)',
    reasonRu:
      primaryReal && primaryOff
        ? `Несовпадение! Реал: ${primaryReal.labelRu} ≠ Офиц: ${primaryOff.labelRu}`
        : 'Должности не совпадают (требуется проверка)',
  };
}

export { FAMILY_BY_ID };
