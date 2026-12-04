# Castwise

Cast-order drills for your Magic: The Gathering Arena deck. Paste a decklist, Castwise reads every card from Scryfall, then quizzes you on the best order to play your cards so your triggers stack up.

Live site: https://cjcasts.github.io/castwise

Created by CJ Kish with help from Claude.

## How it works
- `rules.js` reads each card's Oracle text with a pattern library (life gain, enter triggers, tokens, counters, landfall, prowess, valiant, planeswalker abilities and more), simulates one main phase for every possible order, and builds drills where the order matters.
- `index.html` is the whole app. No server, no accounts; everything runs in your browser.

Assumptions: you have all the mana you need, the opponent does nothing and has no blockers, you start at 20 life.

Card data and images from [Scryfall](https://scryfall.com). Castwise is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
