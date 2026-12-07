// First-time tutorial cards. Wording differs for touch and keyboard.
export const TUT_KEY = 'sbb_tutorial_done';

export interface TutCard { title: string; body: string }

export function tutorialCards(isTouch: boolean): TutCard[] {
  const k = (s: string) => `<span class="kbd">${s}</span>`;
  return isTouch ? [
    { title: 'MOVE AND SPRINT', body: 'Drag anywhere on the left half of the screen: a stick appears under your thumb. Push it to the outer ring, or hold <b>SPRINT</b>, to run flat out. Sprinting drains stamina.' },
    { title: 'PASS AND CATCH', body: 'Tap <b>PASS</b> to throw to the open teammate in the direction you are pushing. You take over the receiver at once. Let go of the stick and they run onto the ball for you.' },
    { title: 'TACKLE: THREE AND IT TURNS OVER', body: 'On defence tap <b>TACKLE</b> next to the ball carrier (<b>SWITCH</b> picks the teammate nearest the ball). A possession survives two tackles: after each, the tackled carrier snaps the ball straight back with the tackler across the neutral zone. The third tackle is a turnover.' },
    { title: 'SHOOT INTO THE SEMICIRCLE', body: 'Tap <b>SHOOT</b> to throw at the semicircular goal. Carrying the ball through the goal scores 7; a throw scores 2 from inside 10 m, 3 from 10-20 m, 4 from 20 m or more. The Keeper guards it.' },
    { title: 'THE ARCHER AND THE PLAY CLOCK', body: 'Tap <b>ARCHER</b> to fire a freezing arrow. It is legal only at a field player of the team with the ball, outside both Keeper Zones: the button dims when there is no legal target. 5 arrows per possession, 5 freeze points per period (carrier 2, others 1). Watch the ring by the scoreboard: 30 seconds to make a play, and it turns red under 8.' },
  ] : [
    { title: 'MOVE AND SPRINT', body: `Move with ${k('W A S D')} or the arrow keys. Hold ${k('Shift')} to sprint. Sprinting drains stamina. Gamepad: left stick, RB to sprint.` },
    { title: 'PASS AND CATCH', body: `Press ${k('Space')} to pass to the open teammate in the direction you are pushing. You take over the receiver at once. Leave the keys alone and they run onto the ball for you.` },
    { title: 'TACKLE: THREE AND IT TURNS OVER', body: `On defence press ${k('J')} next to the ball carrier (${k('K')} switches to the teammate nearest the ball). A possession survives two tackles: after each, the tackled carrier snaps the ball straight back with the tackler across the neutral zone. The third tackle is a turnover.` },
    { title: 'SHOOT INTO THE SEMICIRCLE', body: `Press ${k('L')} to throw at the semicircular goal. Carrying the ball through the goal scores 7; a throw scores 2 from inside 10 m, 3 from 10-20 m, 4 from 20 m or more. The Keeper guards it.` },
    { title: 'THE ARCHER AND THE PLAY CLOCK', body: `Press ${k('E')} to fire a freezing arrow. It is legal only at a field player of the team with the ball, outside both Keeper Zones: the HUD shows TARGET IN ZONE or NO LEGAL TARGET. 5 arrows per possession, 5 freeze points per period (carrier 2, others 1). Watch the ring by the scoreboard: 30 seconds to make a play, and it turns red under 8. ${k('T')} calls a timeout, ${k('Esc')} pauses.` },
  ];
}

export const tutorialDone = () => { try { return localStorage.getItem(TUT_KEY) === '1'; } catch { return true; } };
export const markTutorialDone = () => { try { localStorage.setItem(TUT_KEY, '1'); } catch { /* private mode */ } };
