import { buildFactualEvidence, type CommunityNote, type EvidenceImage, type ImageHit, type ProvenanceTurn, type TextHit } from './evidence-notes';

const photo = (id: string, asset: string, caption: string): EvidenceImage => ({ id, caption, src: `/evidence-demo/${asset}.jpg` });
const images = {
  lilies: photo('D10:IMG_001', 'lilies', 'Water lilies in a gold frame; blue-green reflections across the pond.'),
  dahlia: photo('D11:IMG_001', 'dahlia', 'A magenta dahlia in a glass bottle on the studio windowsill.'),
  sculpture: photo('D12:IMG_002', 'sculpture', 'A teal, two-faced bust in the sculpture gallery.'),
  stage: photo('D13:IMG_002', 'stage', 'Cyan and yellow-green beams above a reflective stage.'),
  robot: photo('D14:IMG_001', 'robot', 'A white robot in a thinking pose beside a wall of equations.'),
};
const caption = (id: string, text: string): EvidenceImage => ({ id, caption: text });
const session = (id: string, title: string, day: string, rows: [string, string, string, string, EvidenceImage[]?][]): ProvenanceTurn[] => rows.map(([time, topic, user, assistant, attachments = []], index) => ({
  id: `${id}-t${index + 1}`, sessionId: id, sessionTitle: title, ordinal: index + 1,
  timestamp: `${day}T${time}:00`, topic, user, assistant, images: attachments,
}));

// Fictional conversations for UI preview. Images are static copies of existing
// gallery fixtures; no retrieval endpoint or active-memory state is involved.
export const DEMO_PROVENANCE: ProvenanceTurn[] = [
  ...session('S01', 'Gallery & studio visit', '2026-10-10', [
    ['10:02', 'Water lilies & the cool palette', 'I am collecting references for a small painting project.', 'What caught your eye in the gallery?'],
    ['10:04', 'Water lilies & the cool palette', 'The water-lily painting. Keep the blue-green reflections as my main color reference.', 'I will associate the pond reflections with your cool-palette study.'],
    ['10:06', 'Water lilies & the cool palette', 'Here is the painting, and another view of a water-lily study.', 'The blue and green brushwork is the part you want to revisit.', [images.lilies, caption('D11:IMG_002', 'An impressionistic water-lily pond with blue, green and pink reflections, enclosed in an ornate gold frame.')]],
    ['10:08', 'Water lilies & the cool palette', 'Yes, focus on the water, not the frame.', 'I will keep the frame as context and the water as the subject.']],
  ),
  ...session('S01', 'Gallery & studio visit', '2026-10-10', [
    ['10:12', 'Lunch break', 'Let us take a lunch break.', 'There is time before the studio visit.'],
    ['10:18', 'Lunch break', 'I left my umbrella in the cloakroom.', 'Pick it up before leaving the gallery.'],
    ['10:25', 'Lunch break', 'Found it. We can head to the studio.', 'Ready when you are.'],
    ['10:40', 'Dahlia by the window', 'The studio has beautiful natural light.', 'It could work well for a still-life study.'],
    ['10:42', 'Dahlia by the window', 'Save this dahlia as a reference for the magenta petals and backlighting.', 'A glass bottle, layered petals and soft window light: a compact still-life reference.', [images.dahlia]],
    ['10:44', 'Dahlia by the window', 'I also have a photo from the train ride. The flower is the study subject, though.', 'The train photograph can remain context for the visit.', [caption('D12:IMG_001', 'A crowded subway car with standing passengers, metal poles and overhead advertisements.')]],
    ['10:50', 'Packing up', 'I will pack my sketchbook.', 'That completes the morning visit.'],
    ['10:55', 'Packing up', 'See you for the afternoon exhibition.', 'We can start a fresh set of exhibition notes.'],
  ]).map((t) => ({ ...t, ordinal: t.ordinal + 4, id: `S01-t${t.ordinal + 4}` })),
  ...session('S02', 'Afternoon exhibition', '2026-10-10', [
    ['14:02', 'The two-faced sculpture', 'I am in the sculpture room now.', 'Which piece should we keep in the visit notes?'],
    ['14:05', 'The two-faced sculpture', 'This teal bust. I like how the profile is built into the back of the head.', 'I will link the bust to your study of multiple viewpoints.', [images.sculpture]],
    ['14:07', 'The two-faced sculpture', 'I want to sketch the outline from two angles.', 'Use the front and side contours as the two sketch references.'],
    ['14:20', 'Moving between rooms', 'The next room opens at half past two.', 'We have a few minutes to walk over.'],
    ['14:32', 'Light & reflection', 'The lighting installation is starting.', 'Watch how the beams change on the floor.'],
    ['14:34', 'Light & reflection', 'Keep this photo of the cyan and yellow-green beams. I also have a photo of the collage from the other room.', 'The stage reflection connects the colors above and below.', [images.stage, caption('D13:IMG_001', 'A colorful collage of figures, abstract shapes and layered paper-like textures.')]],
    ['14:36', 'Light & reflection', 'The reflection is why I took the photo.', 'I will treat the reflective floor as part of the lighting study.'],
    ['14:45', 'Heading home', 'That is all for today.', 'Your gallery and installation references are together.'],
  ]),
  ...session('S03', 'Technology exhibition', '2026-10-14', [
    ['11:01', 'A robot in a thinking pose', 'Save this robot photo. The hand-to-chin pose reminds me of the sculpture visit.', 'I will connect the thinking pose with your earlier interest in sculptural silhouettes.', [images.robot]],
    ['11:03', 'A robot in a thinking pose', 'The equations on the wall make a nice contrast.', 'The visual contrast is a white figure against a dense, dark background.'],
    ['11:09', 'Next stop', 'We are moving to the next exhibition hall.', 'We can start a new note when something catches your attention.'],
  ]),
];
export const DEMO_TEXT_HITS: TextHit[] = [
  { id: 'text-1', score: .94, turnIds: ['S01-t2'] },
  { id: 'text-2', score: .91, turnIds: ['S01-t3'] },
  { id: 'text-3', score: .88, turnIds: ['S01-t9'] },
  { id: 'text-4', score: .85, turnIds: ['S02-t2'] },
  { id: 'text-5', score: .82, turnIds: ['S03-t1'] },
];
export const DEMO_IMAGE_HITS: ImageHit[] = [
  { imageId: images.lilies.id, score: .96, turnIds: ['S01-t3'] },
  { imageId: images.sculpture.id, score: .92, turnIds: ['S02-t2'] },
  { imageId: images.dahlia.id, score: .89, turnIds: ['S01-t9'] },
  { imageId: images.stage.id, score: .86, turnIds: ['S02-t6'] },
  { imageId: images.robot.id, score: .83, turnIds: ['S03-t1'] },
];
export const DEMO_FACTUAL = buildFactualEvidence(DEMO_PROVENANCE, DEMO_TEXT_HITS, DEMO_IMAGE_HITS);

const crop = (image: EvidenceImage, caption: string) => ({ src: image.src!.replace('.jpg', '-crop.jpg'), caption, imageId: image.id });
const community = (index: number, title: string, summary: string, labels: string[], image: EvidenceImage, relations: string[], date = '2026-10-10'): CommunityNote => ({
  id: `B${index}`, title, summary, start: date, end: date,
  nodes: labels.map((label, i) => ({ id: `${index}-n${i}`, label, ...(i === 1 ? { crop: crop(image, label) } : {}) })),
  edges: [[0, 1], [1, 2], [0, 3], [3, 2]].map(([a, b], i) => ({ subject: `${index}-n${a}`, object: `${index}-n${b}`, relation: relations[i], observed: date, start: date })),
});
export const DEMO_COMMUNITIES: CommunityNote[] = [
  community(1, 'Water, color & painting', 'A painting reference connects the gallery visit to the cool-palette study.', ['Mina', 'Water lilies', 'Blue-green palette', 'Painting study'], images.lilies, ['saved', 'contains', 'plans', 'uses']),
  community(2, 'Flowers & natural light', 'The flower, the window and the still-life plan form one visual context.', ['Mina', 'Dahlia', 'Window light', 'Still-life study'], images.dahlia, ['photographed', 'lit by', 'plans', 'uses']),
  community(3, 'Sculpture & viewpoints', 'The teal bust links two viewpoints to the planned contour sketches.', ['Mina', 'Teal bust', 'Two viewpoints', 'Contour sketches'], images.sculpture, ['saved', 'combines', 'plans', 'compare']),
  community(4, 'Light & reflection', 'The lighting installation is connected through its colors and reflective floor.', ['Mina', 'Light beams', 'Stage reflection', 'Lighting study'], images.stage, ['photographed', 'create', 'collects', 'includes']),
  community(5, 'Figure, pose & contrast', 'The robot pose and dark equation wall connect to the earlier silhouette study.', ['Mina', 'Robot', 'Thinking pose', 'Silhouette study'], images.robot, ['saved', 'holds', 'revisits', 'compares'], '2026-10-14'),
];
