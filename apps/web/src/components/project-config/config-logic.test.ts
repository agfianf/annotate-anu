import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Label, LabelAttributeDefinition, ProjectMember } from '../../lib/api-client'
import type { LabelOverview } from '../../lib/project-config'
import { allowedAfter, attributeDetail, cleanAttributes, colorName, cutRound, deletionText, inProjectOrder, isLimited, isSameAttributes, limitText, openJobsText, partOf, repeatedName, shownLabels, shownMembers, thumbnailFor, unusedText, withoutSent } from './config-logic.ts'

const label = (name: string, second: number): Label => ({ id: name, name, color: '#000000', project_id: 1, created_at: `2026-12-20T10:00:${String(second).padStart(2, '0')}Z` })
const numbers = (entries: Record<string, [number, number]>) => new Map(Object.entries(entries).map(([label_id, [image_count, annotation_count]]): [string, LabelOverview] => [label_id, { label_id, image_count, annotation_count, examples: [] }]))
const names = (list: { name: string }[]) => list.map(({ name }) => name).join(' ')
const attribute = (name: string, more: Partial<LabelAttributeDefinition> = {}): LabelAttributeDefinition => ({ id: name, name, type: 'text', ...more })

test('the address names the part, and old links name it after the #', () => {
  assert.equal(partOf(undefined, ''), 'labels')
  assert.equal(partOf('members', ''), 'members')
  assert.equal(partOf(undefined, '#members'), 'members')
  assert.equal(partOf(undefined, 'settings'), 'settings')
  assert.equal(partOf('labels', '#members'), 'labels')
  assert.equal(partOf('nonsense', '#project-name'), 'labels')
})

test('the keys follow the order the labels were made in, not the names the server sorts by', () => {
  assert.equal(names(inProjectOrder([label('bus', 3), label('car', 1), label('van', 2)])), 'car van bus')
  assert.equal(names(inProjectOrder([label('van', 1), label('bus', 1)])), 'bus van')
})

const ordered = [label('car', 1), label('bus', 2), label('van', 3)]
const all = { text: '', sort: 'project', isUnusedOnly: false } as const

test('most used first counts images, then annotations, then the order of the project', () => {
  const overview = numbers({ car: [2, 2], bus: [9, 9], van: [2, 5] })
  assert.equal(names(shownLabels(ordered, { ...all, sort: 'used' }, overview)), 'bus van car')
  assert.equal(names(shownLabels(ordered, { ...all, sort: 'used' }, numbers({ car: [1, 1], bus: [1, 1], van: [1, 1] }))), 'car bus van')
  assert.equal(names(ordered), 'car bus van')
})

test('without numbers no label is called unused and the order stays', () => {
  assert.equal(names(shownLabels(ordered, { text: '', sort: 'used', isUnusedOnly: true })), 'car bus van')
  // One that was only just added has none yet
  assert.equal(names(shownLabels(ordered, { ...all, isUnusedOnly: true }, numbers({ car: [2, 2], bus: [0, 0] }))), 'bus')
})

test('a label is found by any part of its name', () => {
  assert.equal(names(shownLabels(ordered, { ...all, text: ' A' })), 'car van')
})

test('the question before deleting says how much goes', () => {
  assert.match(deletionText(numbers({ a: [612, 14210] }).get('a')), /^14,210 annotations in 612 images are deleted/)
  assert.match(deletionText(numbers({ a: [1, 1] }).get('a')), /^1 annotation in 1 image is deleted/)
  assert.match(deletionText(numbers({ a: [0, 0] }).get('a')), /^No box or outline has this label\. Image tags/)
  assert.match(deletionText(undefined), /could not be loaded/)
})

test('attributes say what they take', () => {
  assert.equal(attributeDetail(attribute('Direction', { type: 'select', options: ['front', 'back'] })), 'One of: front, back')
  assert.equal(attributeDetail(attribute('Hidden', { type: 'boolean' })), 'Yes or no')
  assert.equal(attributeDetail(attribute('Doors', { type: 'number', min: 0, max: 5 })), 'A number from 0 to 5')
  assert.equal(attributeDetail(attribute('Doors', { type: 'number', min: 0 })), 'A number from 0 up')
  assert.equal(attributeDetail(attribute('Plate')), 'Text')
})

test('an attribute without a name is not stored and is no change', () => {
  const saved = [attribute('Plate')]
  assert.deepEqual(cleanAttributes([...saved, attribute(' ')]), saved)
  assert.ok(isSameAttributes(saved, [...saved, attribute('', { id: 'x' })]))
  assert.ok(!isSameAttributes(saved, [attribute('Number plate', { id: 'Plate' })]))
  assert.ok(!isSameAttributes(saved, []))
})

test('two attributes cannot have the same name', () => {
  assert.equal(repeatedName([attribute('Plate'), attribute('Doors')]), undefined)
  assert.equal(repeatedName([attribute('Plate'), attribute(' plate ', { id: 'x' })]), 'plate')
  assert.equal(repeatedName([attribute('', { id: 'x' }), attribute('', { id: 'y' })]), undefined)
})

test('preset colours have names', () => {
  assert.equal(colorName('#3B82F6'), 'Blue')
  assert.equal(colorName('#123456'), '#123456')
})

const picture = { width: 1000, height: 500 }
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.001, `${actual} is not ${expected}`)

test('a cut leaves room round the shape and keeps its proportions', () => {
  const cut = cutRound(picture, { x_min: 0.4, x_max: 0.5, y_min: 0.4, y_max: 0.6 }, { width: 46, height: 46, room: 1.25 })
  near(cut.width, 125)
  near(cut.height, 125)
  near(cut.x, 387.5)
  near(cut.y, 187.5)
})

test('a cut stays inside the picture', () => {
  const cut = cutRound(picture, { x_min: 0, x_max: 0.1, y_min: 0.8, y_max: 1 }, { width: 46, height: 46, room: 1.25 })
  near(cut.x, 0)
  near(cut.y, 375)
})

test('room is given up before the picture ends', () => {
  const cut = cutRound(picture, { x_min: 0.2, x_max: 0.65, y_min: 0, y_max: 0.9 }, { width: 46, height: 46, room: 1.25 })
  near(cut.width, 500)
  near(cut.y, 0)
})

test('a shape too wide for the cut is shown whole', () => {
  const cut = cutRound(picture, { x_min: 0, x_max: 1, y_min: 0.4, y_max: 0.6 }, { width: 46, height: 46, room: 1.25 })
  near(cut.width, 1040)
  near(cut.x, -20)
  near(cut.y, -270)
})

test('a single point still gives a cut', () => {
  const cut = cutRound(picture, { x_min: 0.5, x_max: 0.5, y_min: 0.5, y_max: 0.5 }, { width: 46, height: 46, room: 1.25 })
  assert.ok(cut.width > 0 && cut.height > 0)
})

test('small shapes ask for a larger thumbnail', () => {
  assert.equal(thumbnailFor(500, 1000, 46), '1x')
  assert.equal(thumbnailFor(100, 1000, 46), '2x')
  assert.equal(thumbnailFor(65, 1000, 46), '3x')
  assert.equal(thumbnailFor(10, 1000, 46), '4x')
})

const member = (name: string, role: string, more: Partial<ProjectMember> = {}) =>
  ({ id: name, user_id: name, project_id: 1, role, allowed_task_ids: null, allowed_job_ids: null, created_at: '', updated_at: '', user: { full_name: name, username: name, email: `${name}@example.com` }, ...more }) as ProjectMember

test('the owner stands first, and people are found by name or address', () => {
  const people = [member('Mira', 'maintainer'), member('Sam', 'owner'), member('Jon', 'annotator')]
  const found = (text: string) => shownMembers(people, text, ({ role }) => role === 'owner').map(({ id }) => id).join(' ')
  assert.equal(found(''), 'Sam Mira Jon')
  assert.equal(found('JON@'), 'Jon')
})

test('an empty list of tasks is no limit, as on the server', () => {
  assert.ok(!isLimited(member('Jon', 'annotator', { allowed_task_ids: [] })))
  assert.ok(isLimited(member('Jon', 'annotator', { allowed_job_ids: [3] })))
  assert.equal(limitText(member('Jon', 'annotator', { allowed_task_ids: [1, 2], allowed_job_ids: [3] })), 'Can only open 2 tasks and 1 job of this project')
  assert.equal(limitText(member('Jon', 'annotator')), null)
})

test('open jobs in words', () => {
  assert.equal(openJobsText({ open_job_count: 1, annotated_images: 62, total_images: 100 }), '1 job, 62 of 100 images')
  assert.equal(openJobsText({ open_job_count: 3, annotated_images: 1200, total_images: 3000 }), '3 jobs, 1,200 of 3,000 images')
})

test('what was typed during a save is still to be saved', () => {
  const models = ['sam3']
  assert.deepEqual(withoutSent({ name: 'Two', models, description: 'New' }, { name: 'One', models }), { name: 'Two', description: 'New' })
  assert.deepEqual(withoutSent({ name: 'One' }, { name: 'One' }), {})
})

test('a member of some tasks is not told that nobody uses a label', () => {
  assert.equal(unusedText(true), 'Not used in the tasks you can open')
  assert.equal(unusedText(false), 'No boxes or outlines yet')
})

test('all models are allowed, and new ones too, as long as every one of them is ticked', () => {
  const there = ['sam3', 'a', 'b']
  assert.deepEqual(allowedAfter(there, 'a', there), ['sam3', 'b'])
  assert.equal(allowedAfter(['sam3', 'b'], 'a', there), null)
  // One that was removed can only be unticked
  assert.deepEqual(allowedAfter(['sam3', 'gone'], 'gone', there), ['sam3'])
})
