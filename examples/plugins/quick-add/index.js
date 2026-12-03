'use strict';
// Example plugin: shows commands, prompts, and planner ops.
module.exports.activate = (ctx) => {
  ctx.commands.register({
    id: 'add-to-today',
    title: 'Quick add to today…',
    run: async () => {
      const text = await ctx.ui.prompt({
        title: 'Quick add to today',
        message: 'Type "Category: item", e.g. "Meals: Greek yogurt". Separate several items with commas.',
        placeholder: 'Workout: Push-ups, Plank',
      });
      if (!text) return;
      const [cat, rest] = text.includes(':') ? text.split(/:(.*)/s) : ['Inbox', text];
      const items = (rest || '').split(',').map((s) => s.trim()).filter(Boolean);
      const today = await ctx.planner.getToday();
      const week = await ctx.planner.getWeek(today.week);
      const exists = week.days[today.day].items.some((c) => c.title.toLowerCase() === cat.trim().toLowerCase());
      const ops = exists
        ? items.map((title) => ({ op: 'add', parent: { day: 'today', path: [cat.trim()] }, title }))
        : [{ op: 'add', parent: { day: 'today' }, title: cat.trim(), children: items.map((title) => ({ title })) }];
      await ctx.planner.apply(ops, 'Quick add');
    },
  });

  ctx.commands.register({
    id: 'water',
    title: 'Add water goal to every day this week',
    run: async () => {
      const today = await ctx.planner.getToday();
      const ops = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ op: 'add', parent: { week: today.week, day }, title: 'Hydration', children: [{ title: 'Drink 2 L of water' }] }));
      await ctx.planner.apply(ops, 'Water goal');
    },
  });

  // React to edits (debounced by the app)
  ctx.on('change', () => ctx.log('plan changed'));
};
