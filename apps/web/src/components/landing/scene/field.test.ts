import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BAR, type Box, farAway, inFront, inRows, type Place, seen } from './field.ts'
import { PHOTOS } from './photos.ts'
import { byLight, search, WORDS } from './search.ts'

const ratios = PHOTOS.map(photo => photo.width / photo.height)
const stages: Array<[string, { width: number; height: number }, Box]> = [
  ['small phone', { width: 320, height: 568 }, { left: 20, top: 140, width: 280, height: 330 }],
  ['phone', { width: 390, height: 844 }, { left: 20, top: 235, width: 350, height: 390 }],
  ['phone on its side', { width: 844, height: 390 }, { left: 222, top: 84, width: 400, height: 290 }],
  ['tablet', { width: 768, height: 1024 }, { left: 104, top: 320, width: 560, height: 420 }],
  ['laptop', { width: 1440, height: 900 }, { left: 400, top: 270, width: 640, height: 400 }],
  ['ultrawide', { width: 3440, height: 1440 }, { left: 1230, top: 420, width: 980, height: 620 }],
]
const covers = (place: Place, box: Box) =>
  Math.max(0, Math.min(place.x + place.width / 2, box.left + box.width) - Math.max(place.x - place.width / 2, box.left))
  * Math.max(0, Math.min(place.y + place.height / 2, box.top + box.height) - Math.max(place.y - place.height / 2, box.top))

for (const [name, stage, words] of stages) {
  test(`${name}: no photo covers the words or the bar on top`, () => {
    for (const count of [1, 2, 3, 4, 9, 11]) {
      const front = inFront(stage, words, ratios.slice(0, count))
      assert.equal(front.length, count)
      // The smallest phones have room for two.
      assert.ok(front.filter(Boolean).length >= Math.min(count, stage.height < 600 && stage.width < 400 ? 2 : 4), `only ${front.filter(Boolean).length} of ${count} have a place`)
      front.forEach((place, i) => {
        if (!place) return
        assert.equal(covers(place, words), 0, `photo ${i} of ${count}`)
        assert.ok(place.y - place.height / 2 >= BAR - 1)
        assert.ok(seen(place, stage) > 0.2, `photo ${i} of ${count} is outside: ${seen(place, stage)}`)
      })
    }
    const far = farAway(stage, words, ratios)
    assert.equal(far.length, PHOTOS.length)
    far.forEach(place => assert.equal(covers(place, words), 0))
  })
}

test('the rows fill the box, and the photos that fit come first', () => {
  const box = { left: 420, top: 150, width: 980, height: 750 }
  const fits = search(PHOTOS, 'vehicle')!.photos
  for (const chosen of [null, fits, [3]]) {
    const places = inRows(box, ratios, chosen)
    assert.equal(places.filter(Boolean).length, PHOTOS.length)
    places.forEach((place, i) => {
      assert.ok(place.x - place.width / 2 >= box.left - 0.01 && place.x + place.width / 2 <= box.left + box.width + 0.01, `photo ${i} sticks out`)
      assert.ok(Math.abs(place.width / place.height - ratios[i]) < 1e-6)
    })
    if (chosen !== null && chosen.length > 3) {
      // No row of photos that fit is left half empty.
      for (const { y } of chosen.map(i => places[i])) {
        const ends: number[] = chosen.filter(i => Math.abs(places[i].y - y) < 1).map(i => places[i].x + places[i].width / 2)
        assert.ok(Math.max(...ends) > box.left + box.width - 1, 'a row ends early')
      }
    }
    if (chosen) {
      const last = Math.max(...chosen.map(i => places[i].y))
      assert.ok(places.every((place, i) => chosen.includes(i) || place.y > last))
    }
  }
})

test('every word that is offered finds photos, and says how many things are in them', () => {
  for (const word of WORDS) {
    const answer = search(PHOTOS, word)!
    assert.ok(answer.photos.length >= 2, word)
    assert.equal(answer.says, `${answer.photos.reduce((sum, i) => sum + PHOTOS[i].found, 0)} found`)
    assert.deepEqual(search(PHOTOS, `every ${word.toUpperCase()}s `), answer)
  }
})

test('other words find photos by what is in them or by tag, or nothing', () => {
  assert.deepEqual(search(PHOTOS, 'dog')!.photos.map(i => PHOTOS[i].thing), ['dog'])
  assert.equal(search(PHOTOS, 'dog')!.says, '1 photo')
  assert.ok(search(PHOTOS, 'satellite')!.photos.length >= 1)
  assert.deepEqual(search(PHOTOS, 'zzz'), { photos: [], says: '0 photos' })
  assert.equal(search(PHOTOS, ' '), null)
})

test('the steps of brightness hold every photo once', () => {
  const bins = byLight(PHOTOS)
  assert.deepEqual(bins.flatMap(bin => bin.photos).sort((a, b) => a - b), PHOTOS.map((_, i) => i))
})
