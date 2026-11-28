// ============================================================
//  زعيم الحارة — بيانات اللعبة الأساسية
//  مستخرجة من ملف التصميم (تطبيق_compressed.pdf)
// ============================================================

export const CHARACTERS = [
  { id: 'c01', name: 'مأمون بيك',        img: 'assets/characters/character_02.jpg' },
  { id: 'c02', name: 'معتز',             img: 'assets/characters/character_03.jpg' },
  { id: 'c03', name: 'ابو النار',        img: 'assets/characters/character_04.jpg' },
  { id: 'c04', name: 'ابو بدر',          img: 'assets/characters/character_05.jpg' },
  { id: 'c05', name: 'ابو حاتم',         img: 'assets/characters/character_06.jpg' },
  { id: 'c06', name: 'ابو جودت',         img: 'assets/characters/character_07.jpg' },
  { id: 'c07', name: 'الادعشري',         img: 'assets/characters/character_08.jpg' },
  { id: 'c08', name: 'ابو عصام',         img: 'assets/characters/character_09.jpg' },
  { id: 'c09', name: 'الزعيم ابو صالح',  img: 'assets/characters/character_10.jpg' },
  { id: 'c10', name: 'العقيد ابو شهاب',  img: 'assets/characters/character_11.jpg' },
];

export const WEAPONS = [
  { id: 'w01', name: 'عصاية',      img: 'assets/weapons/weapon_02.jpg' },
  { id: 'w02', name: 'مسدس',       img: 'assets/weapons/weapon_03.jpg' },
  { id: 'w03', name: 'شعلة نار',   img: 'assets/weapons/weapon_04.jpg' },
  { id: 'w04', name: 'ملح انجليزي',img: 'assets/weapons/weapon_05.jpg' },
  { id: 'w05', name: 'بارودة',     img: 'assets/weapons/weapon_06.jpg' },
  { id: 'w06', name: 'بخاخ البق',  img: 'assets/weapons/weapon_07.jpg' },
  { id: 'w07', name: 'جنزير',      img: 'assets/weapons/weapon_08.jpg' },
  { id: 'w08', name: 'حبل',        img: 'assets/weapons/weapon_09.jpg' },
  { id: 'w09', name: 'خنجر',       img: 'assets/weapons/weapon_10.jpg' },
  { id: 'w10', name: 'حنش',        img: 'assets/weapons/weapon_11.jpg' },
];

// المكان مرتبط بموقع على الخريطة (nodeId)
export const PLACES = [
  { id: 'p01', name: 'الغوطة',          img: 'assets/places/place_02.jpg', node: 'PL_GHOUTA' },
  { id: 'p02', name: 'دكانة ابو عصام',  img: 'assets/places/place_03.jpg', node: 'PL_ESSAM' },
  { id: 'p03', name: 'دكانة ابو مرزوق', img: 'assets/places/place_04.jpg', node: 'PL_MARZOUQ' },
  { id: 'p04', name: 'دكانة ابو النار', img: 'assets/places/place_05.jpg', node: 'PL_NAR' },
  { id: 'p05', name: 'الحمّام',          img: 'assets/places/place_06.jpg', node: 'PL_HAMMAM' },
  { id: 'p06', name: 'الأهوة',           img: 'assets/places/place_07.jpg', node: 'PL_AHWA' },
  { id: 'p07', name: 'المخفر',           img: 'assets/places/place_08.jpg', node: 'PL_MAKHFAR' },
  { id: 'p08', name: 'المضافة',          img: 'assets/places/place_09.jpg', node: 'PL_MADAFA' },
  { id: 'p09', name: 'فرن ابو بشير',    img: 'assets/places/place_10.jpg', node: 'PL_FORON' },
  { id: 'p10', name: 'المغارة',          img: 'assets/places/place_11.jpg', node: 'PL_MAGHARA' },
];

export const CARD_BACKS = {
  character: 'assets/characters/character_01.jpg',
  weapon:    'assets/weapons/weapon_01.jpg',
  place:     'assets/places/place_01.jpg',
  help:      'assets/help/back.jpg',
};

// ============================================================
//  كروت صندوق المساعدة (19 نوعاً)
//  effect = المعرّف الذي يفهمه محرك اللعبة
// ============================================================
export const HELP_CARDS = [
  { key: 'nams',      name: 'النمس',        copies: 2, hold: false,
    img: 'assets/help/nams.jpg',
    text: 'بإمكانك الانتقال الى أي مكان في الخريطة.' },
  { key: 'mino_inte', name: 'منو انتي',     copies: 2, hold: false,
    img: 'assets/help/mino_inte.jpg',
    text: 'تستطيع أن تكشف كرت عشوائي لأي لاعب، ودون تحديد نوع الكرت.' },
  { key: 'farari',    name: 'الفراري',      copies: 2, hold: false,
    img: 'assets/help/farari.jpg',
    text: 'تُخرج من الحارة الى أقرب صندوق مساعدة في الطريق الترابي، ويُسمح لك بالتنقل في المنطقة الترابية فقط لمدة جولتين، أو حتى يسحب أحد اللاعبين كرت العفو العام.' },
  { key: 'muabbad',   name: 'المؤبد',       copies: 1, hold: false,
    img: 'assets/help/muabbad.jpg',
    text: 'يُمنع اللاعب من التنقل والسؤال، ولكن يمارس دور "المجيب" بشكل طبيعي. تعود اللعبة طبيعية فقط عند سحب أحد اللاعبين كرت العفو العام.' },
  { key: 'edam',      name: 'الإعدام',      copies: 1, hold: false,
    img: 'assets/help/edam.jpg',
    text: 'تخرج من اللعبة لمدة 3 جولات، وفي كل جولة تسحب كرت مساعدة. إذا سُحب كرت عفو عام تعود لاعباً طبيعياً، وإلا تخرج نهائياً وتُكشف كروتك.' },
  { key: 'afw',       name: 'العفو العام',  copies: 2, hold: false,
    img: 'assets/help/afw.jpg',
    text: 'تُزال أحكام الإعدام والمؤبد والفراري عن جميع اللاعبين (باستثناء من أُعدم نهائياً بعد 3 جولات).' },
  { key: 'abo_tayeb', name: 'أبو الطيب',    copies: 2, hold: true,
    img: 'assets/help/abo_tayeb.jpg',
    text: 'يمكنك الذهاب للقاء أبو الطيب في مكانه أسفل يمين الخريطة، ليكشف لك عنصراً من عناصر الجريمة من اختيارك، ولكن عليك بعدها أن تصرّح بتوقعك للجريمة فوراً.' },
  { key: 'khayyal',   name: 'الخيّال',      copies: 2, hold: false,
    img: 'assets/help/khayyal.jpg',
    text: 'خطواتك مضروبة بـ 2 لمدة جولتين.' },
  { key: 'abo_satour',name: 'أبو ساطور',    copies: 2, hold: false,
    img: 'assets/help/abo_satour.jpg',
    text: 'اختر لاعباً لمحاولة قتله أو أهمل الكرت. يرمي كل طرف نرداً؛ إذا تشابها في الفردي/الزوجي يموت اللاعب المستهدف، وإلا ينجو ويختار الثأر أو المسامحة. في مبارزة الثأر: التشابه يقتل صاحب الكرت (المهاجم الأصلي)، والاختلاف يقتل الثائر.' },
  { key: 'stayf',     name: 'صطيف',         copies: 2, hold: false,
    img: 'assets/help/stayf.jpg',
    text: 'يُكشف لك أحد الكروت دون علم بقية اللاعبين.' },
  { key: 'daya',      name: 'الداية',       copies: 2, hold: true,
    img: 'assets/help/daya.jpg',
    text: 'احتفظ بالكرت حتى يأتي دورك مرة أخرى. خلال هذه الجولة اضغط عليه بعد أن يكشف أي لاعب كرتاً رداً على سؤال، فترى ذلك الكرت. يُستعمل مرة واحدة، ويُهمَل إن جاء دورك ولم تستعمله.' },
  { key: 'qarrabat',  name: 'قرّبت',        copies: 1, hold: false,
    img: 'assets/help/qarrabat.jpg',
    text: 'يرمي جميع اللاعبين النرد، ومن يحصل على أكبر من 3 يصبح من عضاوات الحارة. يصوّت العضاوات على إنهاء اللعبة بعد جولة واحدة، وصاحب أقرب توقع هو الفائز.' },
  { key: 'baladiya',  name: 'البلدية',      copies: 1, hold: false,
    img: 'assets/help/baladiya.jpg',
    text: 'تحدّى بقية اللاعبين بالنرد واحداً تلو الآخر؛ عند تشابه النرد (زوجي/فردي) يكشف لك المجيب كرت "المكان" الذي يحمله، دون علم البقية.' },
  { key: 'nufous',    name: 'النفوس',       copies: 1, hold: false,
    img: 'assets/help/nufous.jpg',
    text: 'تحدّى بقية اللاعبين بالنرد واحداً تلو الآخر؛ عند تشابه النرد (زوجي/فردي) يكشف لك المجيب كرت "الشخصية" الذي يحمله، دون علم البقية.' },
  { key: 'darak',     name: 'دورية الدرك',  copies: 1, hold: false,
    img: 'assets/help/darak.jpg',
    text: 'تحدّى بقية اللاعبين بالنرد واحداً تلو الآخر؛ عند تشابه النرد (زوجي/فردي) يكشف لك المجيب كرت "السلاح" الذي يحمله، دون علم البقية.' },
  { key: 'naql_jutha',name: 'نقل الجثة',    copies: 2, hold: false,
    img: 'assets/help/naql_jutha.jpg',
    text: 'يحق لك تعديل عنصر "المكان" في الجريمة ونقله الى المكان الذي بحوزة لاعب تختاره، ويُعلَن ذلك للجميع.' },
  { key: 'abo_diab',  name: 'أبو دياب',     copies: 2, hold: false,
    img: 'assets/help/abo_diab.jpg',
    text: 'يغمض جميع اللاعبين أعينهم، ويقوم حامل كرت "مأمون بيك" بكشفه لك وحدك.' },
  { key: 'nazmiyya',  name: 'نظمية',        copies: 2, hold: true,
    img: 'assets/help/nazmiyya.jpg',
    text: 'اختر لاعباً تعتقد أنه كشف الجريمة، ويُحجب عنه خيار "كشف الجريمة" لمدة جولة كاملة.' },
  { key: 'kashf_jasous', name: 'كشف الجاسوس', copies: 3, hold: false, mafiaOnly: true,
    img: 'assets/help/kashf_jasous.png',
    text: 'تقوم بكشف الكرت لبقية اللاعبين، ويُكشف لك وحدك من هو اللاعب الذي يحمل كرت الجاسوس (في طور المافيا فقط).' },
];

export const CATEGORIES = { character: 'الشخصية', weapon: 'السلاح', place: 'المكان' };

// ============================================================
//  كروت طور «مافيا زعيم الحارة»
// ============================================================
export const MAFIA_CARD_BACK = 'assets/mafia/back.png';

export const MAFIA_CARDS = [
  {
    key: 'spy',
    name: 'الجاسوس',
    img: 'assets/mafia/spy.png',
    team: 'mafia',
    text: 'يحاول منع اللاعبين من كشف الجريمة، وفي كل جولة له محاولة لقتل لاعب وإخراجه من اللعبة. يفوز إذا قُضي على بقية اللاعبين.',
  },
  {
    key: 'sniper',
    name: 'قناص الصالحين',
    img: 'assets/mafia/sniper.png',
    team: 'good',
    text: 'مواطن صالح، ولديه في كل جولة فرصة لمحاولة قتل من يشكّ أنه الجاسوس.',
  },
  {
    key: 'detective',
    name: 'المحقق',
    img: 'assets/mafia/detective.png',
    team: 'good',
    text: 'يحق له في كل جلسة السؤال عن أي لاعب إن كان جاسوساً أم لا، ويُكشف له كرت المافيا الخاص بذلك اللاعب.',
  },
  {
    key: 'doctor',
    name: 'الدكتور',
    img: 'assets/mafia/doctor.png',
    team: 'good',
    text: 'له في كل جولة الحق في اختيار لاعب ليحميه من محاولة الاغتيال (من الجاسوس أو قناص الصالحين).',
  },
  {
    key: 'citizen',
    name: 'مواطن صالح',
    img: 'assets/mafia/citizen.png',
    team: 'good',
    text: 'كرت بلا خواص — مواطن صالح يشارك في التصويت وكشف الجريمة.',
  },
];

