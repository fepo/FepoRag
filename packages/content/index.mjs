import houses from './houses.json' with { type: 'json' };
import classes from './classes.json' with { type: 'json' };
import spells from './spells.json' with { type: 'json' };
import monsters from './monsters.json' with { type: 'json' };
import seals from './seals.json' with { type: 'json' };
import items from './items.json' with { type: 'json' };
import maps from './maps.json' with { type: 'json' };

export const contentBundle = {
  houses,
  classes,
  spells,
  monsters,
  seals,
  items,
  maps,
};

export { houses, classes, spells, monsters, seals, items, maps };
export default contentBundle;
