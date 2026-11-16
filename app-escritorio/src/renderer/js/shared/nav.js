// Junta las entradas del menú por su grupo, en el orden en que aparece cada grupo por primera vez.
export function groupNav(items) {
  const groups = [];
  for (const item of items) {
    let group = groups.find((g) => g.name === item.group);
    if (!group) groups.push((group = { name: item.group, items: [] }));
    group.items.push(item);
  }
  return groups;
}
