# Project Planner Modularization Plan

## Current Dependency Graph

### Model layer (`src/model/`) — circular deps present
```
model.js ↔ agenda.js (each imports from the other)
model.js ↔ routines.js (model imports cleanRepeat/dueOccurrences/describeRepeat)
model.js ↔ processes.js (model imports stageKeyOf/cleanModule/moduleTag)
model.js ↔ calendar.js
model.js → util.js (uid)
agenda.js → focus.js, routines.js, model.js, calendar.js
schedule.js → agenda.js, model.js, calendar.js
stages.js → model.js, calendar.js
templates.js → model.js, processes.js, stages.js
gcal.js → schedule.js, model.js, calendar.js, agenda.js
setup.js → schedule.js, model.js, calendar.js
flowops.js → model.js, calendar.js, json.js (IO)
validate.js → schedule.js, calendar.js, model.js
missed.js → calendar.js
focus.js → routines.js, model.js
planning.js → routines.js, model.js
sample.js → model.js
docs.js, skills.js, dayplan.js, calendar.js, timesheets.js — no internal imports
```

### State layer (`src/state/`)
```
actions.js → model/* (all), agenda, focus, templates, stages, docs, host, util, taskdefaults (UI), store, sync, calendar
store.js → model/schedule, model/model, util, host, model/validate
sync.js → model/* (flowops, dayplan, schedule, setup, agenda, model/slots), io/* (profile, json), state/store, model/calendar, util, sync-kit
gcal.js → model/*, state/sync, state/store, model/calendar
mode.js → host, model/places, state/store
activity.js → host, model/calendar
```

### Main entry (`src/main.js`)
Imports from: store, actions, sample, json, host, dialog, mode, sidebar, gantt, taskgrid, resources, network, projects, people, schedules, settings, docs, today, kanban, alltasks, teamschedule, calendar, running, priority, bottom, toolbar, sync (~25 modules)

### UI layer (`src/ui/`) — cross-imports present
UI imports from: model/*, io/*, state/*, host, util, and each other (gantt↔calendar, toolbar↔dialog, etc.)

## Proposed Module Boundaries

### Layer 1: Core utilities (no internal deps)
These can be extracted first and are safe to do independently:

| Module | Contents | Depends on |
|--------|----------|------------|
| `lib/util.js` | uid, deepClone, el, clear, XML parsing | nothing |
| `model/calendar.js` | parseDuration, isoValid, toDay, fromDay, makeCalendar, weekday, weekStart, localDate | util (uid for calendar IDs?) |
| `io/json.js` | serialize, parse | nothing |
| `io/csv.js` | CSV read/write | nothing |
| `io/zip.js` | zip utilities | nothing |

### Layer 2: Domain modules (extracted from model.js)

Split `model.js` (1857 lines) into domain modules:

| Module | Responsibilities | Extracted from |
|--------|-----------------|----------------|
| `model/tasks.js` | Task creation, outline levels, ancestors/descendants, WBS, parentIndex, spentOn | model.js task CRUD |
| `model/links.js` | Dependency graph, topoOrder, link/unlink, linkChain, linksOf, linkError | model.js links |
| `model/resources.js` | Resources, assignments, people directory merge, getResource, personResource | model.js resources |
| `model/states.js` | Stages, phases, modules, setSummaryStage, moduleFromSummary, addModuleTasks | model.js states |
| `model/events.js` | Calendar events, pieces, saveEvent, removeEvent, eventsOf | model.js events |
| `model/pins.js` | Pinned blocks, pinsOf, setPin, removePin, clearPins | model.js pins |
| `model/config.js` | Fields, timeBlocks, slots, feeds, buffer, agenda defaults | model.js config |
| `model/tasks.js` | isSummary, childrenOf, ancestors, wbsCodes, descendants | model.js hierarchy |
| `model/feeds.js` | addFeed, removeFeed, setFeedField, setFeedEvents, getFeed | model.js feeds |
| `model/timesheets.js` | addTimesheet, removeTimesheet, setTimesheetField | model.js timesheets |
| `model/activity.js` | logActivity | model.js activity |
| `model/project.js` | createProject, newTask, newResource, commentOnProject | model.js project factory |

### Layer 3: Composite modules (depend on Layer 2)

| Module | Responsibilities | Depends on |
|--------|-----------------|------------|
| `model/schedule.js` | computeSchedule, resourceLoad, validate scheduling | calendar, tasks, links, config |
| `model/agenda.js` | time blocks, slots, focus, agenda planning | calendar, schedule, model.js exports (focusOf, makeFocus, etc.) |
| `model/routines.js` | Routine parsing, repeat logic, describeRepeat | calendar, tasks |
| `model/processes.js` | stageKeyOf, cleanModule, moduleTag | util |
| `model/focus.js` | Focus state | routines |
| `model/stages.js` | Stage management (separate from model.js states) | tasks, states |
| `model/gcal.js` | Google Calendar sync | schedule, events, pins, links, tasks, agenda, calendar |
| `model/setup.js` | Project setup, fresh copy | schedule, tasks, states, calendar |
| `model/templates.js` | Template management | tasks, resources, states, stages |
| `model/validate.js` | Schedule validation, pin conflict check | schedule, calendar, pins |
| `model/flowops.js` | Sync operations (OP_TYPE, applyOps, applyToRecord) | tasks, json |
| `model/dayplan.js` | Day plan aggregation | calendar, agenda |
| `model/missed.js` | Missed items detection | calendar |
| `model/planning.js` | Planning helpers | routines, tasks |
| `model/sample.js` | Sample project generator | tasks |
| `model/docs.js` | Docs management | — |
| `model/skills.js` | Skills registry | — |
| `model/places.js` | Location/match logic | — |
| `model/timesheets.js` | Timesheet operations | — |

### Layer 4: State layer (depends on Layer 2-3)

| Module | Responsibilities | Depends on |
|--------|-----------------|------------|
| `state/store.js` | Store, subscribe, set, undo/redo, loadProject, autosave | schedule, tasks, json, util, validate |
| `state/commands.js` | All editing commands (extracted from actions.js) | tasks, links, resources, states, events, pins, timesheets, config, feeds, stages, focus, agenda, setup, templates, docs |
| `state/flows.js` | Multi-step workflows (quick add, new project, connect calendar, sync) | commands, setup, gcal, json |
| `state/sync.js` | Remote sync, conflict resolution, keeps edits | flowops, dayplan, schedule, setup, agenda, json, profile, store, calendar, util, sync-kit |
| `state/gcal.js` | Google Calendar state management | gcal, schedule, links, sync, store, calendar |
| `state/mode.js` | Mode switching, place matching | places, host |
| `state/activity.js` | Activity tracking | host, calendar |

### Layer 5: UI layer (depends on Layers 1-4)

Group UI modules by view family:

| Package | Modules |
|---------|---------|
| `ui/views/` | gantt.js, kanban.js, calendar.js, today.js, alltasks.js, network.js, teamschedule.js, priority.js, resources.js |
| `ui/panels/` | sidebar.js, taskgrid.js, projects.js, people.js, schedules.js, settingspage.js, running.js |
| `ui/components/` | toolbar.js, bottom.js, dialog.js, blockmenu.js, taskpanel.js, motionimport.js, newproject.js, projectsheet.js, settingspage.js, stagetemplates.js, taskdefaults.js, datepick.js, grid.js, icons.js, inputRules.js, orderable.js, repeatpick.js, resolve.js, toggle.js, triggers.js, character.js |
| `ui/feeds/` | docs.js, mdnotes.js, markdown.js, motion.js, mspdi.js, stronglifts.js, exportImage.js, sample.js, skills.js, events.js, schedules.js |

### Layer 6: Main entry

| File | Depends on |
|------|-----------|
| `main.js` | store, commands, mode, all UI views/panels/components, toolbar, dialog, host, sample, json, sync |

## Circular Dependencies to Break

1. **model.js ↔ agenda.js**: agenda.js imports `isSummary, timeBlocks, getTimeBlock, timeBlockIdsOf, slotsOf, feeds, bufferOf, getResource, identityOf, pinsOf, eventsOf, eventPieces, URGENCIES, urgencyOf, attentionOf` from model.js. model.js imports `BLOCK_CHOICES, parseTime` from agenda.js. 
   - **Fix**: Move shared constants (BLOCK_CHOICES, URGENCIES) to `model/calendar.js` or a new `model/constants.js`. Move agenda-specific getters to `model/agenda.js`. model.js only needs `parseTime` from agenda.

2. **actions.js imports from UI (`taskdefaults.js`)**: The command layer depends on UI defaults.
   - **Fix**: Move task defaults to `model/tasks.js` or `model/config.js`.

3. **actions.js imports from host.js**: Commands post to the shell.
   - **Fix**: Pass a `post` callback to actions or move `host.post` into a separate `state/bridge.js`.

4. **UI cross-imports**: Many UI modules import from each other.
   - **Fix**: Define clear interfaces in `ui/components/`. Panels consume views + components; views don't import panels.

## Execution Order (safest to riskiest)

1. **Extract constants** → `model/constants.js` (BREAKS model.js ↔ agenda.js cycle)
2. **Move task defaults** → `model/config.js` (BREAKS actions.js → UI dep)
3. **Split model.js** into domain modules (biggest impact, most lines reduced)
4. **Update agenda.js** to import from new modules
5. **Update schedule.js** similarly
6. **Update remaining model consumers** (gcal, setup, templates, stages, etc.)
7. **Refactor actions.js** to import from new module exports
8. **Refactor UI imports** to use clean module boundaries
9. **Update main.js** imports
