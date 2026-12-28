// Tough-spot help for the caddie: awkward lies, trouble shots and shot shapes.
// Advice is written for a right-hander; the lefty flip is stated once per answer.
// Returns { title, lines } or null when the question isn't about one of these.

const has = (q, words) => words.some((w) => (w.includes(' ') ? q.includes(w) : new RegExp(`\\b${w}`).test(q)));
const high = (ctx) => ctx.tier.id === 'high' || ctx.tier.id === 'new';
const low = (ctx) => ctx.tier.id === 'scratch' || ctx.tier.id === 'low';

export function lieAnswer(q, ctx) {
  // Ball above / below your feet (sidehill lies)
  if (has(q, ['above my feet', 'above your feet', 'ball above', 'ball is above', 'higher than my feet', 'higher than your feet'])) {
    return {
      title: 'Ball above your feet',
      lines: [
        'The ball will curve left (for a righty). Aim to the right of your target and let it come back.',
        'Choke down an inch or two. The ball is closer to you, so the club is effectively longer.',
        'Stand a little taller, with your knees flexed, and keep your weight on the balls of your feet from start to finish. The slope pulls you back toward your heels, so do not let yourself fall backward. The swing will be flatter than normal.',
        high(ctx) ? 'Take one extra club and swing at 75%. Balance matters more than distance here.' : 'Take a little extra club and swing at about 80%. Finish balanced.',
      ],
    };
  }
  if (has(q, ['below my feet', 'below your feet', 'ball below', 'ball is below', 'lower than my feet', 'lower than your feet'])) {
    return {
      title: 'Ball below your feet',
      lines: [
        'The ball will curve right (for a righty). Aim left of your target and let it drift back.',
        'Bend your knees more, sit into the shot, and keep your weight toward your heels. The slope pulls you toward your toes, so hold that posture all the way through the swing.',
        'Grip the end of the club. You are reaching for it, so do not choke down.',
        high(ctx) ? 'Take one extra club and make a smooth 3/4 swing. A topped ball is the common miss, so stay down through it.' : 'A little extra club helps, since this lie costs a bit of distance. Stay down until the ball is gone.',
      ],
    };
  }
  // Uphill / downhill lies
  if (has(q, ['downhill lie', 'down hill lie', 'ball is downhill', 'ball on a downslope', 'downslope', 'down slope', 'downhill stance', 'ball is on a downhill', 'hanging lie ', 'ball going downhill'])) {
    return {
      title: 'Downhill lie',
      lines: [
        'Set your shoulders parallel to the slope, so your lead shoulder is lower. Put most of your weight on your front foot.',
        'Ball a touch back of center. The slope takes loft off the club, so the ball comes out low and runs out more.',
        'Use enough loft: take a club with more loft than the number says, and aim for a landing spot short of the flag, since it will run out.',
        'Swing along the slope and finish low. Do not try to help the ball up, that is how it gets bladed or fat.',
        high(ctx) ? 'Misses go right and thin. Aim a little left and play to the middle of the green over the flag.' : 'The miss tends to go right, so aim a touch left and trust the slope.',
      ],
    };
  }
  if (has(q, ['uphill lie', 'up hill lie', 'ball is uphill', 'ball on an upslope', 'upslope', 'up slope', 'uphill stance', 'ball is on an uphill', 'ball going uphill'])) {
    return {
      title: 'Uphill lie',
      lines: [
        'Set your shoulders parallel to the slope, so your back shoulder is lower. Weight a bit toward your back foot.',
        'Ball slightly forward of center. The slope adds loft, so the ball flies higher and shorter.',
        'Take one more club, two if the hill is steep. Swing at 80% and follow the slope up with your finish.',
        'The common miss is a pull to the left. Aim a touch right of the target.',
      ],
    };
  }
  if (has(q, ['sidehill', 'side hill', 'sloping lie', 'uneven lie', 'on a slope', 'on a hill', 'standing on a hill'])) {
    return {
      title: 'Uneven lie',
      lines: [
        'Match your shoulders to the slope and let your weight settle on the downhill foot. Never fight the hill.',
        'Ball above your feet: it goes left, so aim right. Ball below: it goes right, so aim left. Uphill is higher and shorter, downhill is lower and longer.',
        'Take a little extra club, swing 3/4, and finish balanced. Balance beats power on every slope.',
      ],
    };
  }
  // Pine straw
  if (has(q, ['pine straw', 'pinestraw', 'pine needles', 'pine needle', 'needles', 'pine cones', 'pinecone', 'straw'])) {
    return {
      title: 'Pine straw',
      lines: [
        'Pine straw is slick, so dig your feet in and make a smooth 3/4 swing. A big swing is how you slip and miss it.',
        'Ball in the middle of your stance, grip down a bit, and hit the ball first. The needles underneath are slippery, so a sweep works better than a steep chop.',
        'Take one more club than the yardage says. It usually comes out lower and without much spin.',
        'Look for roots and pine cones behind the ball. They are loose impediments, so you can move them, but do not touch the ball. If it moves, put it back and play on, no penalty.',
        high(ctx) ? 'If there is any lip, tree or root in front of you, play a short iron back to the fairway. One safe shot beats a hero shot.' : null,
      ],
    };
  }
  // Thick rough
  if (has(q, ['thick rough', 'deep rough', 'heavy rough', 'long rough', 'in the rough', 'in rough', 'sitting down', 'sat down', 'long grass', 'tall grass', 'high grass', 'ball in the grass', 'sunk in', 'buried'])) {
    return {
      title: 'Thick rough',
      lines: [
        'First job is getting it out. Grass twists the club and grabs the hosel, so pick a club with more loft than you want.',
        'Ball back of center, hands a little ahead, grip firm, and hit down steeply. No sweeping, you need to get to the ball.',
        'If it is sitting up on top, it can come out hot with no spin and fly farther than normal. If it is down in the grass, it will come out dead, so take more club and expect it to run less.',
        high(ctx) ? 'From deep rough, wedge it back to the fairway. A wedge to 100 yards out beats a 6-iron that goes 40 yards.' : low(ctx) ? 'Only go for the green if the ball is sitting up. Otherwise take your wedge, play it to the best spot, and leave yourself a full shot.' : 'Go for the green only if the ball is sitting up and there is no water. Otherwise lay up to a full wedge number.',
      ],
    };
  }
  // Trees, punch outs, low shots
  if (has(q, ['behind a tree', 'behind the tree', 'behind tree', 'stuck behind', 'under a tree', 'under the tree', 'in the trees', 'in trees', 'tree', 'trees', 'punch out', 'punch shot', 'punching', 'low branch', 'branches', 'knockdown', 'knock down', 'low shot', 'hit it low', 'hit it lower', 'bump and run'])) {
    return {
      title: 'Trouble shot',
      lines: [
        'Rule one: take your medicine. Find the safest gap back to the fairway, not the prettiest gap to the green. A bogey is a fine score from the trees.',
        'The punch: use a 6 or 7-iron, ball back in your stance, hands ahead, and weight 60% on your front foot. Make a short backswing (hip high) and a short, low finish. Keep your hands ahead of the ball through impact.',
        'Pick a gap you can clear with room to spare, and a place to land it in the fairway. Do not aim at a gap that is the size of the ball.',
        'If there is no clear shot, taking an unplayable lie costs 1 stroke and gives you a drop within 2 club lengths. That beats hitting a second shot into the tree.',
        'Under low branches, hit a low runner: 5 or 6-iron, ball back, putting-style stroke, and let it roll.',
      ],
    };
  }
  // Ball in a divot, hardpan, bare lies
  if (has(q, ['divot', 'hardpan', 'hard pan', 'bare lie', 'tight lie', 'no grass', 'dirt', 'cart path lie'])) {
    return {
      title: 'Tight or bad lie',
      lines: [
        'Ball back in your stance, hands a little forward, and weight on your front foot. You want to hit it first, then the ground.',
        'Take one more club, grip down an inch, and make a smooth 3/4 swing. The ball will come out lower.',
        'Do not try to lift it. Let the loft do the work and hit down through it.',
        'From hardpan, a bump and run with a hybrid or 8-iron is safer than a wedge, which can bounce off the ground and skull it.',
      ],
    };
  }
  // Shot shapes
  if (has(q, ['hit a fade', 'hit a draw', 'play a fade', 'play a draw', 'work the ball', 'work it', 'shape the', 'shape it', 'curve it', 'how do i fade', 'how do i draw', 'how to fade', 'how to draw', 'cut it', 'cut shot', 'fade it', 'draw it', 'fade the', 'draw the', 'fade shot', 'draw shot', 'hit a cut'])) {
    const wantFade = has(q, ['fade', 'cut']) && !has(q, ['draw']);
    const wantDraw = has(q, ['draw']) && !has(q, ['fade', 'cut']);
    const fade = [
      'Fade (curves left to right for a righty): aim your feet and shoulders a bit left of the target, and point the clubface at the target. That is open to your stance.',
      'Swing along your body line, left of the target. The face stays open to that line, so the ball starts left and curves back right.',
      'The ball will fly a touch higher and shorter, so take one more club.',
    ];
    const draw = [
      'Draw (curves right to left for a righty): aim your feet and shoulders a bit right of the target, and point the clubface at the target. That is closed to your stance.',
      'Swing along your body line, right of the target. The face stays closed to that line, so the ball starts right and curves back left.',
      'The ball will fly lower and roll out more, so take a little less club.',
    ];
    const tail = high(ctx)
      ? 'Be honest, though: shaping shots is tough under pressure. Playing your natural curve and aiming for it is the higher percentage play.'
      : 'Start with small adjustments. Aiming 10 yards off line is plenty, and commit to the shot you picked.';
    return {
      title: wantDraw ? 'Hitting a draw' : wantFade ? 'Hitting a fade' : 'Shaping the ball',
      lines: wantDraw ? [...draw, tail] : wantFade ? [...fade, tail] : [...fade, ...draw, tail],
    };
  }
  return null;
}
