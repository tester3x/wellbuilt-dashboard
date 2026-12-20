import { parsePullChat, parseFeet, chatTimestamp } from '../pullParser';
const msg = (body: string, time = '3:41:19 PM') => `[9/20/26, ${time}] Driver: ${body}`;

test.each([
  ['Kahuna', 'Kahuna 5', '5,7', '4.8', 5 + 7 / 12, 4 + 8 / 12],
  ['Kahuna', 'Kahuna 5', '5.1', '4', 5 + 1 / 12, 4],
  ['Gunslinger Federal', 'Gunslinger Federal 3', '3.8', '2,7', 3 + 8 / 12, 2 + 7 / 12],
  ['Cyclone', 'Cyclone 4', '4', '3.2', 4, 3 + 2 / 12],
])('keeps the first gauge separate from a %s heading', (heading, well, top, bottom, topFeet, bottomFeet) => {
  const rows = parsePullChat(msg(`${heading} \n${top}\n${bottom}\n165`), {
    levelNotation: 'feet_inches', wellNames: [well],
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ wellName: well, tankLevelFeet: topFeet, bottomLevelFeet: bottomFeet, bblsTaken: 165, issues: [] });
});

test('holds an ambiguous Kahuna heading even when the first gauge starts with 5', () => {
  const [row] = parsePullChat(msg('Kahuna\n5.1\n4\n165'), {
    levelNotation: 'feet_inches', wellNames: ['Kahuna 1', 'Kahuna 5'],
  });
  expect(row.wellName).toBe('');
  expect(row.tankLevelFeet).toBeCloseTo(5 + 1 / 12);
  expect(row.issues).toContain('Choose the well for this shorthand message');
});

test.each(['Iceman','ICEMAN FED CTB','Kahuna 5'])('foreign heading %s after gauges cannot use a single-well default',name=>{
 const [row]=parsePullChat(msg(`15.5\n13.5\n${name}\n150 bbls`),{levelNotation:'feet_inches',defaultWell:'MAVERICK FED CTB',wellNames:['MAVERICK FED CTB']});
 expect(row.wellName).not.toBe('MAVERICK FED CTB');
 if(!row.wellName)expect(row.issues).toContain('Choose the well for this shorthand message');
});
test.each(['Maverick\n15.5\n13.5\n150 bbls','15.5\n13.5\nMaverick\n150 bbls','15.5\n13.5\n150 bbls'])('same scoped shorthand or no heading remains valid: %s',body=>{
 const [row]=parsePullChat(msg(body),{levelNotation:'feet_inches',defaultWell:'MAVERICK FED CTB',wellNames:['MAVERICK FED CTB']});
 expect(row.wellName).toBe('MAVERICK FED CTB');expect(row.bblsTaken).toBe(150);expect(row.issues).toEqual([]);
});
describe('historical pull parser', () => {
  test.each([
    ['00:39:21','12:38','2026-10-24T05:38:00.000Z'],
    ['12:39:21','12:38','2026-10-24T17:38:00.000Z'],
    ['00:39:21','00:38','2026-10-24T05:38:00.000Z'],
    ['00:39:21','1238','2026-10-24T05:38:00.000Z'],
    ['12:39:21','1238','2026-10-24T17:38:00.000Z'],
  ])('bare noon/midnight clock %s / %s follows the nearby post', (posted,stated,expected)=>{
    const details=stated.includes(':')?`${stated}\n185 bbls`:`185 bbls\n${stated}`;
    const [row]=parsePullChat(`[10/24/2026, ${posted}] Test Driver: Cyclone 2 10.4/8.3\n${details}`,{levelNotation:'feet_inches'});
    expect(row.dateTimeUTC).toBe(expected);expect(row.issues).toEqual([]);
    expect(row.tankLevelFeet).toBeCloseTo(10+4/12);expect(row.bottomLevelFeet).toBe(8.25);expect(row.bblsTaken).toBe(185);
  });
  test('distant bare noon remains review-only and an explicit meridiem is never reversed',()=>{
    const body=(time:string)=>`[10/24/2026, 00:39:21] Test Driver: Cyclone 2 10.4/8.3\n${time}\n185 bbls`;
    expect(parsePullChat(body('12:38 PM'))[0].issues).toContain('Stated time is far from the post; confirm the pull date and time');
    expect(parsePullChat('[10/24/2026, 08:39:21] Test Driver: Cyclone 2 10.4/8.3\n12:38\n185 bbls')[0].issues).toContain('Pull time lacks AM/PM; confirm');
  });
  test('decimal feet and feet/inches remain distinct', () => {
    expect(parseFeet('7.11')).toBe(7.11);
    expect(parseFeet('7’11')).toBeCloseTo(7 + 11 / 12);
    expect(parseFeet('7 11')).toBeCloseTo(7 + 11 / 12);
    expect(parseFeet('7-12')).toBeNull();
  });
  test('labelled pull uses written volume, not a channel default', () => {
    const [row] = parsePullChat(msg('Cyclone 2-21-16H\nTop: 8.6\nBottom: 6.4\n140 bbls'), { defaultBbls: 165 });
    expect(row.tankLevelFeet).toBe(8.6);
    expect(row.bblsTaken).toBe(140);
    expect(row.issues).toEqual([]);
    expect(row.dateTimeUTC).toBe('2026-09-20T20:41:19.000Z');
  });
  test('channel default fills unnamed shorthand but never overrides an explicit other well', () => {
    const rows = parsePullChat(msg('8 8\n7 8\n185.             341p') + '\n' + msg('Cyclone 2- 9.4/8.2\n185bbls'), { defaultWell: 'Kahuna 5' });
    expect(rows[0].wellName).toBe('Kahuna 5');
    expect(rows[0].bblsTaken).toBe(185);
    expect(rows[0].dateTimeUTC).toBe('2026-09-20T20:41:00.000Z');
    expect(rows[1].wellName).toBe('Cyclone 2');
  });
  test('separate 24-hour pull time wins over message time', () => {
    const [row] = parsePullChat(msg('9’1\n8’1\n185\n1422'), { defaultWell: 'Kahuna 5' });
    expect(row.dateTimeUTC).toBe('2026-09-20T19:22:00.000Z');
    expect(row.tankLevelFeet).toBeCloseTo(9 + 1 / 12);
  });
  test('ambiguous shorthand without mapping is review-only', () => {
    expect(parsePullChat(msg('9’1\n8’1\n185\n1422'))[0].issues).toContain('Choose the well for this shorthand message');
  });
  test('dispatch, deleted posts and tank descriptions do not become pulls', () => {
    const text = [msg('Service: 130 bbls Heavy water from Kahuna 5-6-7H take to another pad'), msg('This message was deleted'), msg('6 TANK SETUP\n400 Bbls/20 FT High\nONLY 4 tanks active')].join('\n');
    expect(parsePullChat(text)).toEqual([]);
  });
  test('malformed slash levels are surfaced instead of guessed', () => {
    expect(parsePullChat(msg('Kahuna 5- 7.8.6.9\n165 bbls'))[0].issues).toContain('Inferred level separator needs historical validation');
  });
  test('date filtering keeps an auditable excluded row', () => {
    expect(parsePullChat(msg('Kahuna 5- 8.2/7.2\n185 bbls'), { startDate: '2026-09-21' })[0].excluded).toBe(true);
  });
  test('DST gaps and duplicate wall times require review', () => {
    expect(() => chatTimestamp('3/8/26', '2:30 AM')).toThrow();
    expect(() => chatTimestamp('11/1/26', '1:30 AM')).toThrow();
  });
  test('Android export and day-first dates', () => {
    const [row] = parsePullChat('20/9/26, 15:41 - Driver: Kahuna 5- 8.2/7.2\n185 bbls', { dateOrder: 'dmy' });
    expect(row.dateTimeUTC).toBe('2026-09-20T20:41:00.000Z');
  });
});

test('inline bottom-level clock and punctuation preserve driver shorthand',()=>{const [r]=parsePullChat('[10/2/26, 10:29:52 PM] Driver: Gunslinger 3\n13 4\n10 10.          1029p',{defaultBbls:165});expect(r.tankLevelFeet).toBeCloseTo(13+4/12);expect(r.bottomLevelFeet).toBeCloseTo(10+10/12);expect(r.bblsTaken).toBe(165);expect(r.dateTimeUTC).toBe('2026-10-03T03:29:00.000Z');expect(r.issues).toEqual([]);});
test('T/B gauge abbreviations and written barrels are pulls',()=>{const [r]=parsePullChat('[10/2/26, 11:26 PM] Driver: Gunslinger 5\nT 13.0\nB 10.5\n170 bbl',{defaultBbls:165});expect(r.tankLevelFeet).toBe(13);expect(r.bottomLevelFeet).toBe(10.5);expect(r.bblsTaken).toBe(170);expect(r.issues).toEqual([]);});


test.each(['10 3/9.3','10.3/9.3','10 3/9 3'])('slash pair accepts supported level formats: %s', pair => {
 const [row] = parsePullChat(msg('Kahuna 5- '+pair+'\n165 bbls'));
 expect(row.tankLevelFeet).toBeCloseTo(pair.startsWith('10.3') ? 10.3 : 10.25);
 expect(row.bottomLevelFeet).toBeCloseTo(pair.endsWith('9 3') ? 9.25 : 9.3);
 expect(row.bblsTaken).toBe(165);
 expect(row.issues).toEqual([]);
});

test('bare compact time attached to bottom resolves against post without consuming spaced inches',()=>{
 const [row]=parsePullChat('[10/4/2026, 4:21:08 PM] Driver: Kahuna 5\n12\n11.    420\n185 bbls');
 expect(row.tankLevelFeet).toBe(12);expect(row.bottomLevelFeet).toBe(11);expect(row.bblsTaken).toBe(185);expect(row.dateTimeUTC).toBe('2026-10-04T21:20:00.000Z');expect(row.issues).toEqual([]);
 const [spaced]=parsePullChat('[10/4/2026, 4:21:08 PM] Driver: Kahuna 5\n12 3\n11 4\n185 bbls');expect(spaced.tankLevelFeet).toBe(12.25);expect(spaced.bottomLevelFeet).toBeCloseTo(11+4/12);expect(spaced.dateTimeUTC).toBe(spaced.postedAt);
 const [far]=parsePullChat('[10/4/2026, 10:21:08 PM] Driver: Kahuna 5\n12\n11.    420\n185 bbls');expect(far.issues).toContain('Pull time lacks AM/PM; confirm');
});

test.each(['11’ 11”','11\' 11"','11′ 11″','11 ft 11 in'])('spaced feet and inch marks parse without confusing decimal feet: %s',value=>{
 expect(parseFeet(value)).toBeCloseTo(11+11/12);
});
test('Watford post with spaced curly quotes preserves top bottom written barrels and posting time',()=>{
 const [row]=parsePullChat('[10/5/2026, 4:17:08 PM] Driver: Kahuna 1\n11’ 11”\n4’ 11”\n140 bbl',{wellNames:['Kahuna 1'],defaultBbls:165});
 expect(row.wellName).toBe('Kahuna 1');expect(row.tankLevelFeet).toBeCloseTo(11+11/12);expect(row.bottomLevelFeet).toBeCloseTo(4+11/12);expect(row.bblsTaken).toBe(140);expect(row.dateTimeUTC).toBe('2026-10-05T21:17:08.000Z');expect(row.issues).toEqual([]);
 expect(parseFeet('11’ 12”')).toBeNull();expect(parseFeet('11’ 11” junk')).toBeNull();
});

test('bare one oclock resolves to a nearby afternoon post; inferred separator remains provisional',()=>{
 const [r]=parsePullChat('[10/6/26, 1:19:44 PM] Driver: Kahuna 5\n8.8\n7.7\n185\n1:00');expect(r.dateTimeUTC).toBe('2026-10-06T18:00:00.000Z');expect(r.issues).toEqual([]);
 const [typo]=parsePullChat('[10/6/26, 1:19:44 PM] Driver: Kahuna 5- 8.8.6.9\n165 bbls');expect(typo.tankLevelFeet).toBe(8.8);expect(typo.bottomLevelFeet).toBe(6.9);expect(typo.inferredSeparator).toBe(true);
});

test('clock after T/B levels is time, never barrels; driver default beats group fallback',()=>{
 const chat='[10/07/2026, 12:52:55] Test Driver: Gunslinger 3\nT 15-1\nB 12-5\n12:22 pm';
 const [row]=parsePullChat(chat,{defaultBbls:165,driverDefaultBbls:{'Test Driver':185}});
 expect(row.bblsTaken).toBe(185);expect(row.dateTimeUTC).toBe('2026-10-07T17:22:00.000Z');expect(row.issues).toEqual([]);
 expect(parsePullChat(chat)[0].bblsTaken).toBeNull();
 expect(parsePullChat(chat.replace('12:22 pm','170 bbls\n12:22 pm'),{driverDefaultBbls:{'Test Driver':185}})[0].bblsTaken).toBe(170);
});

 test('Pesek shorthand resolves only to the configured Pesek 10 well',()=>{
 const chat='[10/09/2026, 10:27:38] Anthony: Pesek\n12’ 3”\n3’ 9”\n170 bbl';
 const rows=parsePullChat(chat,{wellNames:['Pesek 10']});
 expect(rows).toHaveLength(1);expect(rows[0].wellName).toBe('Pesek 10');expect(rows[0].tankLevelFeet).toBe(12.25);expect(rows[0].bblsTaken).toBe(170);
 expect(parsePullChat(chat,{wellNames:['Atlas 1']})[0].issues).toContain('Choose the well for this shorthand message');
 expect(parsePullChat(chat.replace('Pesek\n','Pesek 12\n'),{wellNames:['Pesek 10']})[0].wellName).toBe('');
 });

test('double slash keeps Kahuna decimal levels and explicit barrels', () => {
  for (const [top, bottom] of [[7.3, 6.4], [7.0, 6.1]]) {
    const [row] = parsePullChat(msg(`Kahuna 5- ${top}//${bottom}\n165 bbls`), { defaultWell: 'Kahuna 5' });
    expect(row.tankLevelFeet).toBe(top);
    expect(row.bottomLevelFeet).toBe(bottom);
    expect(row.bblsTaken).toBe(165);
    expect(row.issues).toEqual([]);
  }
});

// Pump status after the matched well must not displace the first gauge.
test('leading On annotation preserves gauges, volume and message timestamp', () => {
 const [row]=parsePullChat(msg('Atlas 1. On\n11’ 5”\n7’ 8”\n150 bbl'),{wellNames:['Atlas 1'],defaultBbls:165});
 expect(row.wellName).toBe('Atlas 1');
 expect(row.tankLevelFeet).toBeCloseTo(11+5/12);
 expect(row.bottomLevelFeet).toBeCloseTo(7+8/12);
 expect(row.bblsTaken).toBe(150);
 expect(row.dateTimeUTC).toBe(row.postedAt);
 expect(row.issues).toEqual([]);
});
test('unknown prose and pump-status-only messages do not become fabricated pulls', () => {
 const [held]=parsePullChat(msg('Atlas 1. Unknown note\n11 5\n7 8\n150 bbl'),{wellNames:['Atlas 1']});
 expect(held.issues).toContain('Unreadable levels');
 expect(parsePullChat(msg('Atlas 1. On'),{wellNames:['Atlas 1']})).toEqual([]);
});
