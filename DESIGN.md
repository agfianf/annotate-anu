# Design rules

The pictures are loud. The app is quiet. People come here to look at images for hours, so everything around the images stays calm.

These rules hold for every page. The comment below a rule has the date and the words of the owner; when two rules seem to conflict, the newer one wins.

## Surfaces

1. **Panels on a page share 1 px lines on one white sheet, with no shadow and no grey behind them.** Menus, dialogs and other things that float keep their shadow. A project in the list of projects keeps its roomy card.
   Why: joined panels look planned and loose boxes look piled up.
   The two side panels of Explore lie on faint squared paper (`grid-paper`), and nothing else does.
   <!-- 2026-12-31: "inspired from vals.ai design taste (not structure)", then "vals.ai ya" -->
   <!-- 2027-01-01: "aku mau di sini ada grid paper background gitu sih untuk right sidebar dan left sidebar" -->
2. **Every corner is 2 px (`rounded-xs`).** Only people and status dots are round (`rounded-full`).
   Why: one corner everywhere makes pages look related.
   Dropdowns are square, 0 px: the button, what it opens, and everything in there. `Floating` and `triggerClass` do that by themselves, so write `rounded-xs` inside as anywhere else.
   <!-- 2026-12-31: the same words -->
   <!-- 2027-01-02, of dropdowns: "tapi A kenapa ada roundednya? nyebelin. rigid aja" -->

## Type and colour

3. **Newsreader for page titles and the findings of Home, Inter for working text, JetBrains Mono for numbers, dates and column names.** Never a serif for a name in a list, a button or a paragraph.
   Why: the font tells you what kind of text it is.
   <!-- 2026-12-31: the same words -->
4. **Green is never a brand colour.** The brand is white, near-black and blue. Green means good (`success-*`), or belongs to labels and data.
   Why: green came from an old palette that nobody chose.
   <!-- 2026-12-24: "the green color is very bad just to be honest" -->
5. **A status is a dot and a word (`StatusDot`, colours from `lib/status.ts`), never a coloured pill.**
   Why: too many coloured badges competed.
   <!-- 2026-12-29: the owner chose the calmer lists -->

## Charts

6. **Home always has charts. Each answers a question about the work and links to where you act on it.**
   Why: Home without them feels lonely, and a chart has to be nice and useful. The link makes it useful.
   <!-- 2026-12-31: "the dashboard home feels so lonely i hope can put nicely some charts or vizualizations nicely and usefull" -->
7. **Progress is a row of ticks, never a plain bar. In a chart of jobs, one square is one job.**
   Why: you can count it and check it.
   <!-- 2026-12-31: "inspired from vals.ai design taste (not structure)", then "vals.ai ya" -->

The charts of Explore have colors of their own (`--chart-*` in `index.css`), and use them for nothing else: red, green and blue for the three channels, blue for images, objects and boxes, amber for polygons, `--others` for all images behind the chosen ones, stripes (`chart-zone`) for what counts as a problem. Boxes and polygons stay apart for people who see no red or no green. The name of each chart is its title, bold and near-black (`type-name`), and the one sentence that says what it shows is a small grey line below it. A click in a chart always filters.
<!-- 2027-01-02: "title titlenya kurang terhighlight jadi susah baca chartsnya [...] text bawah kotak merah itu terlalu gede dan terlalu mencolok" -->

A chart of numbers in Explore has counts at the side, real values below, a range bar with two handles, and fields for exact numbers. What is chosen is blue and the rest grey. All images behind a filter are a thin line on a scale of its own, so that 18 of 369 can be read too.
<!-- 2027-01-01: "grafiknya ngg user friendly stylenya, bingung cara pakainya"; of two drawings the owner chose "A. Batang + slider" -->

## Pages

8. **A number, a name or an action appears once on a page.**
   Why: repeats are what makes a page feel piled up. Home once said 40% three times.
   <!-- 2026-12-31: "there is no consistency, semua asal numpuk" -->
9. **Each item in a list has one button with a blue outline (variant `open`) that names the step: Open, Continue, Start, Fix, Review.** Filters sit behind one Filter button, rare actions in the menu at the end.
   Why: too much competed, and it was not clear what opens an item.
   <!-- 2026-12-29: the owner called the lists overwhelming -->
10. **Lists and forms stop at 1440 px, in the middle, title included.** Pages of images fill the window. The menu can always collapse.
    Why: in a very wide row the name, the status and the buttons are too far apart to follow.
    <!-- 2026-12-26: approved by the owner -->
11. **Home and the list of projects never show photos of a project, only its abstract picture.** A task may show one photo, and the overview inside a project shows photos where somebody has to look at them: the latest jobs and what needs a look.
    Why: the photos filled the screen and looked bad in the menu.
    <!-- 2026-12-25: the owner chose small cards without photos -->
    <!-- 2027-01-02, for the overview: "show sneakpeak/sample image that not good in statistics?" -->

## Parts

- **A copy of the app that is not the real one** says so with an amber line across the top of every page, and its label, such as DEV, beside the version and in front of the title of the tab. The real one shows none of it.
Use these before you write your own. They are in `apps/web/src/components/ui/` unless a path is given.

- **Page:** `PageHeader`, `Panel` and `PanelStrip` (a strip with a name, and rows below it), `Toolbar` above a list, `tabClass` for tabs, `SidePanel`, `Modal`. Everything starts 24 px from the left, in line with the title.
- **Place:** `ProjectName` (`components/projects/ProjectPath.tsx`) puts the name of a project in a detection box, in the colour of its picture. The box is drawn when the project is opened. A page below a section of a project has `ProjectPath` in front of its title: a line leaves the box and has a point at each step, project, section, page. Never a path of words with slashes next to the box.
  <!-- 2026-12-31: "better give effect like bbox detection animations with highlight colored and give path when tasks and jobs", then of a path with slashes: "i like detection drawer in project name but with the path it is feel unnatural" -->
- **List:** `SearchField`, `FilterMenu`, `Choice`, `Button` with the variant `open`, `ActionsMenu`. The black `Button` is for the one next step of a page.
- **Dropdown:** one look for every list and menu. Never the `<select>` of the browser, and never a surface of your own.
  - `Choice` for one of several, in a bar, a form (`isField`) or a narrow panel (`isSmall`). `OptionList` is the list inside, for one or for several. `ActionsMenu` for what can be done with one thing. `Floating` for any other small panel at a button; it finds its place, scrolls, closes and gives the focus back. `useAnchor` holds the button and whether it is open, `colouredOptions` makes rows of labels or tags, and `personOption` one of a person. Two have their own place and only the look: the menu of a shape, at the pointer, and the folders below a field for a path (`PathAutocomplete`).
  - Rows are 32 px with no lines between them. What is chosen is light blue with a blue tick at the right, and where several can be chosen each row has a box at the left. A line stands only before what differs in kind, such as deleting.
  - From 8 options on a list has a search by itself. Labels, people and tags always have one: give `search`, such as “Find a label”.
  <!-- 2027-01-02: "i wanna standarize all dropdown we have this app to be 100x better and follow system design", then of three drawings "A. Quiet rows" and a search "From 8 options" -->
- **State:** `StatusDot` for tasks and jobs, `StateDot` for anything else, such as a bucket or a run. `ProgressBar` and `ProgressLine` draw ticks, and `ProgressRing` does for something that has a limit. `EmptyState`, `ErrorState`.
- **Type:** `type-title`, `type-finding`, `type-name`, `type-figure`, `type-column`, then `text-sm`, and `text-xs text-gray-600` for details. No other sizes.
- **Colour:** `bg-white` for the sheet, `bg-band` for strips and hovered rows, `border-rule` for every line, `bg-brand-50` for what is chosen.

## The overview of a project

- **It greets by first name, says the one thing that matters to this role, and has one black button for it.** A maintainer hears about reviews, an annotator about their own jobs.
  <!-- 2027-01-02: "please reconsider the role and hame, give some like `Hi <name>!`" -->
- **It is a board of one's own that starts full.** Each role has a start, people add the panels they need, and a board that somebody changed is never changed by others.
  <!-- 2027-01-02: "i like C! but by default is by A that can add own panel/charts/informations that they need" -->
- **A panel has a strip with its name and at most one link, then a finding in a full sentence, then the chart or list.** Panels in a row end at the same height and share their lines. A list that is longer scrolls inside its panel.
- **What is probably wrong is shown, not only counted:** samples with the shape drawn on them, and a button that opens all of them to fix.
  <!-- 2027-01-02: "show sneakpeak/sample image that not good in statistics?" -->
- **Looking changes nothing.** The README and a job open at the side, and a job that was looked at is not started.
  <!-- 2027-01-02: "button to sneakpeak last task/jobs!" -->
- **How much one person did is for maintainers and that person.** Others read that somebody annotated, without a number.

## The annotation page

- **The table of annotations keeps its columns and colours.**
- **A look for the shapes is chosen from pictures.** The sliders are behind *Details*.
- **The label of a shape is chosen at the tool that draws it.**
- **The model stands on the left, at the head of the AI tools that ask it.**
- **How a model is used is set in the project, never here.** The panel of a tool holds what belongs to this image, such as words and example boxes, and says the rest in one line. Only images without a project have the settings beside the tool.
  <!-- 2027-01-02: "ribet deh klo settingsnya itu di page annotation [...] better di level project dan juga level model page" -->
- **The class of the whole image stands above the list of annotations:** one line per tag category, with what a model suggests right below the line it is about. Accept and reject look and work as they do for shapes, and the keys decide about the shapes first.
  <!-- 2027-01-03: chosen from two drawings, “Tag per kategori” and “Jadi saran dulu” -->
- **As long as nothing is wrong, saving is a cloud without words.**
  <!-- 2027-01-01: "annotations/objects table details i think no need to change", "appearence need add some preset to select [...] easy to grab", "label can select when selct rect/polygon like CVAT method/way", "models can move to left sidebar", "upda to date can be more compact" -->

## Explore

- **The upper half of an image selects it and starts a drag, the lower half opens it.** The same as in Files. Only the half below the pointer gets a tint, blue above and dark below, with a half transparent icon and no words.
  <!-- 2027-01-01: "ketika dihover baru ada color fade gitu. untuk atas bawah beda [...] icon aja dan semi transparent, soalnya mengganggu!" -->
- **A selected image has a thin edge with square corners,** 1.5 px, in the colour of its verdict: blue while it has none, green for good, red for needs a fix. Its checkbox has the same colour. Objects have no verdict, so theirs is blue.
  <!-- 2027-01-02: "improve selected image to be thin and minimalist rigid (also the color can change to blue (gray?), green, red, orange) based on situations review status!" -->
- **No file name lies on an image by default.** It comes with the pointer as a tooltip, and can be shown from the filters on the left.
  <!-- 2027-01-02: "by default no need to show image/filename!" -->
- **What met a filter about objects stands out on the images:** it is drawn in front with a second outline, the other shapes step back, and the corner says how many of how many.
  <!-- 2027-01-01: "untuk yang terfilter object/images harusnya terhighlight" -->
- **Filters are on the left, Analytics on the right,** each behind a folded strip at its edge. Width, height, channels and file size are in Analytics only.
  <!-- 2027-01-01: "+ Add chart seharusnya bisa hilang, di adakan aja di rightside untuk buka analytics" -->
- **What was filtered or selected can be annotated together as a set,** across tasks and jobs. A set is a temporary list. The annotations stay those of the jobs, and an image that is fixed stays in the set. It has a tab of its own, says that it is temporary and how long it is kept, and ends only when somebody confirms it. Everybody in the project sees it and who made it, and only that person or a maintainer ends it. What a button did to something out of sight is told where the button was, with a way to go there and one to undo it.
  How full the list is stands in it as a circle of ticks (`ProgressRing`) with the numbers beside it. It gets amber from 80%, red when it is full, and a word for both.
  <!-- 2027-01-02: "biarkan 200, dan tunjukkan loadsnya (dalam circle load), maintainer bisa menghapus beberapa jika ingin, atau bisa di atur maxnya, kasih warning makin tinggi makin apa gitu" -->
  <!-- 2027-01-02: "simpan set di server aja biar bisa dibagi ke tim" -->
  <!-- 2027-01-02: "add to the set apa artinya? kok kek ngg terjadi apa-apa?", then "bikin lah list sesi set anotasi temporary yang kebukan beserta bisa di archive/delete sesinya" -->
  <!-- 2027-01-02: "enable auto-process but i still like to confirm set is okay [...] it will open new tabs! and its clear like temporary sets!" -->
  <!-- 2027-01-01: "Harus ada temporary annotate page yang bisa nampung hasil filter, atau selected images/objects [...] meskipun beda task/jobs!" -->
- **A review happens in the grid or in the large view, with the same two verdicts and the same keys.** In the grid only the bad images are marked; the rest is approved at once, and only what was on the screen counts as seen.
- **What stops matching the filters leaves at once,** before the server answers, without a motion, and the numbers go down with it. The next image takes its place, also below the pointer. Undo and a failed save put it back where it was.
  <!-- 2027-01-02: "when tag or label it as good/need-fix it will instantly disappear becauase not-reviewed anymore... i think this is should be instantly change in explore when others filtering and changes conditions!" -->
- **A verdict is a small square with a tick or an exclamation mark,** so that it is not told by its colour alone. During a review it stands where the checkbox is.
- **Shapes have a thin dark edge around their colour,** so that they stay visible on any picture. Names never cover each other; the larger shape keeps its name.
- **The bar over the images stands out from them:** a light ground, a strong edge, and a head in the colour of the chosen images. Verdicts are green and red, tags blue, models violet.
  <!-- 2027-01-01: "we need to improve this a bit color full and highlighted becauase hard too see" -->
- **Highlight is a button above the images,** not a switch in a panel. It and *Export* are icons without a word, because the bar is short of room. How dark it gets is behind the arrow beside it, in the same five levels as on the annotation page.
  <!-- 2027-01-01: "where is highlight button that highlight (dimmed outside polygon/bbox)?", then "no need text i think, it just eating space", then "bisa pilih level dimnya seperti annotation page?", and "make export button just only icon" -->
- **Objects lie on black, each in a tile of its own shape,** in rows of the same height that fill the width, so that hundreds can be compared at a glance and no black is wasted beside them. Only a shape like a line has some left. Below each one: the dot of its label, the name, and the longer side in pixels. Small objects fill their tile too, and the number of pixels says why one looks blurred. *Images | Objects* and *Black | Original* are switches of two words in the second row.
  <!-- 2027-01-01: "do we have cropped/clipped bbox/segmentation feature to show? the background should be black", concept A of three: "oke bangun dulu aja!" -->
  <!-- 2027-01-01: "background hitamnya fit dengan object ngg?", then "rapatkan serapat - rapatnya", and about the squares "kok ngg fit to cropped object?" -->
  <!-- 2027-01-01: "improve and implement our design systeom on explore page", "bring multiselect dragging, implement half select half fullscreen", "improve drawed annotations too" -->

## Checks

`apps/web/src/lib/design.test.ts` counts corners other than 2 px (rule 2), status pills (rule 5), `<select>` elements and menus with a surface of their own (Parts, Dropdown), and fails when there is one.
