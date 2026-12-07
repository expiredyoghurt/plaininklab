// Starter topics (written for this app - not MOE material). Each has three picture prompts as TEXT descriptions: the
// description is what the AI examiner is told the picture shows. Admin > Topics can edit, add and switch topics off.
// Seeded once, when the topics table is empty.
export const SEED_TOPICS = [
  {
    id: "seed-courage", title: "Being Courageous", tags: ["courage", "overcoming fear"],
    pictures: [
      { description: "A girl in a school uniform stands at the edge of a stage, gripping a sheet of paper, while a hall of pupils watches and a teacher gives her an encouraging nod." },
      { description: "A boy stands at the top of the tallest slide in a playground, looking down nervously, while a younger child waits at the bottom." },
      { description: "A pupil stands at a classroom door with a broken vase on the floor behind them and a teacher approaching with a questioning look." },
    ],
  },
  {
    id: "seed-gratitude", title: "Showing Gratitude", tags: ["gratitude", "kindness"],
    pictures: [
      { description: "A boy hands a small hand-made card to an elderly hawker at a busy food centre stall, who looks surprised and smiling." },
      { description: "A girl packs a bag of stationery and old story books into a box labelled 'For the school donation drive' beside a thank-you note." },
      { description: "A family at a void-deck table receives a plate of food from a neighbour, with a child waving from the doorway behind." },
    ],
  },
  {
    id: "seed-leadership", title: "Leadership", tags: ["leadership", "teamwork"],
    pictures: [
      { description: "A group of pupils huddled around a half-finished science project, arguing, while one pupil steps forward holding a sheet of ideas." },
      { description: "A pupil wearing a class monitor badge stands at the front of a noisy classroom as everyone looks at the clock before an event." },
      { description: "A team in CCA uniforms sits on a bench after a lost match, heads down, as their captain stands up to speak to them." },
    ],
  },
  {
    id: "seed-right", title: "Doing What Is Right", tags: ["honesty", "integrity"],
    pictures: [
      { description: "A pupil crouches in a school corridor holding a wallet they have just found, with a classmate walking away in the distance." },
      { description: "Two friends sit at an exam table; one has a tiny note hidden under the desk and glances nervously at the other." },
      { description: "A girl stands in front of a class noticeboard holding a torn poster while a friend whispers urgently in her ear." },
    ],
  },
  {
    id: "seed-fear", title: "Overcoming a Challenge", tags: ["perseverance", "challenge"],
    pictures: [
      { description: "A boy stands at the edge of a swimming pool in goggles, his coach beside him pointing to the deep end, with other children already swimming." },
      { description: "A girl sits at a piano with a pile of crumpled music sheets beside her and a recital poster pinned on the wall behind." },
      { description: "A pupil stares at a very low mark circled in red on a test paper, with a stack of revision books on the desk." },
    ],
  },
];
