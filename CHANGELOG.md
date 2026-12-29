# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **Citation:** the README and `CITATION.cff` cite the published paper, [https://doi.org/10.1021/acs.jcim.6c03857](https://doi.org/10.1021/acs.jcim.6c03857).

## [1.0.17] - 2026-12-28

### Added

- **Command line:** start GateWizard with structure and trajectory files. `gatewizard-gui-linux protein.pdb` opens that structure. Several coordinate files open as independent molecules. A topology followed by a DCD, XTC, or other trajectory opens the movie, and `--stride`, `--first`, and `--last` choose the frames. `--traj-mols` plays several PDBs as one trajectory. `--models all` loads every model in a multi-model file. A saved view or animation JSON opens the same way, or with `--view` and `--animation`. A second launch sends the new files to the open window. `gatewizard-gui-linux --help` prints the options.
- **Skin representation:** a smooth molecular surface from Geogram, by Bruno Lévy and Matthieu Chavent. Choose heavy atoms or the backbone and adjust the shrink factor. Saved views and animations keep these settings.
- **Styles:** the **Styles** button in the Representations panel applies a ready-made look, such as Skin, Goodsell, Studio, or Membrane. Each style has a preview of chains A and B of 6RV2, and you can switch the previews between dark and light backgrounds. You can save your own styles and undo a change. The menu also includes residue, glowing, artistic, and studio-material styles, plus lighter styles for large structures. Studio materials such as glass, chrome, velvet, and marble are also available on each representation.
- **Animation safe area:** the viewport says when the current view is not saved as a frame. The export guide stays on the 3D view, and the rest of the UI stays usable.
- **Animation labels:** each label has a timeline row, grouped under **Labels**, showing when it is visible. Fade in and fade out can be edited from that row. Label keys can be selected, moved, duplicated, and deleted like the other timeline keys.
- **Representation menu:** the arrow next to the style of a representation (**Cartoon**, **vdW**, …) opens a list to choose one directly. Clicking the style name still moves to the next one.

### Changed

- **API requirement:** the app requires gatewizard **>= 1.0.58**.
- **Ligand bonds:** ligands shown as ball and stick use bond colors by atom (split) by default.
- **Animation scene settings:** capturing a key on any timeline track also saves changes to the background and lighting. Backgrounds blend between keys, and Goodsell and glowing materials switch halfway through a transition.
- **Builder lipid picker:** the **Ext** column is now **Amber**. It shows ✓ for the 258 lipids whose parameters ship with the Amber lipid force field (lipid21 / lipid17), and stays blank for the 3770 PACKMOL-Memgen Lipid_ext lipids, which are not part of Amber. Their validity should be checked in the literature. The narrower column leaves more room for the chemical name. Hovering a row or the selected lipid names its parameter source, a selected Lipid_ext lipid shows **PACKMOL-Memgen** after its name, and search matches `amber` or `memgen`.
- **Equilibration ensemble:** the protocol's **Ensemble** select is now **Production ensemble**, since it only sets the Production stage. Hovering it explains that minimization and equilibration stages keep the protocol's ensemble, and hovering a stage's **Ensemble** says where its value comes from.
- **Equilibration stage details toggle:** replaced the small chevron on the far right of the **Equilibration protocol** heading with a **Hide details** / **Show details** button right after **Save**.
- **Builder ligand/solute force-field warning:** selecting a discouraged force-field and charge-method pairing (GAFF2 + AM1-BCC or GAFF + ABCG2) now shows an explicit warning message below the **Charges** select in addition to the amber highlight.
- **MemPro settings descriptions:** hovering any MemPro option (main and advanced settings) in the Visualize tab now shows a short description, so flags like **Dual membrane**, **Peripheral protein**, **Use weights**, and **Flip orientation** are self-explanatory.
- **Builder lipid list:** an **Amber lipids only** checkbox hides PACKMOL-Memgen Lipid_ext lipids and shows the lipids whose parameters ship with the Amber lipid force field.
- **Sequence viewer:** each chain is one horizontal row with a residue-number ruler, and hovering a letter shows the residue name and number, such as **Asp265**.
- **Viewer speed:** Auto-generate and changing a representation respond almost right away, also with more than 100,000 atoms. Cartoons, tubes, and surfaces are built in the background, and the previous shape stays until the new one is ready. Orbiting, trajectory playback, and animations are smoother and use less memory. If spheres or sticks look wrong on a graphics card, turn off **Fast atoms and sticks** in Settings.
- **Loading large systems:** structures and trajectories with many atoms open faster, mostly because assigning secondary structure no longer goes through lipids and water.
- **Animation toolbar:** the button that deletes a keyframe is now on the right, next to **Clear**, away from the button that saves one.

### Fixed

- **Goodsell outlines:** atom and bond outlines now stay visible where neighboring atoms overlap, so the drawing shows the inner contour lines as well as the outer edge.
- **Animation representations:** replacing a keyed representation with Auto-generate, then capturing a later key, blends the old view out and the new ones in. The later key shows only the generated representations, and that transition survives saving and reloading the animation or a view.
- **WSL display scaling:** splash, main window, and maximize convert Windows DIP work areas to X11 pixels. At 125% (and similar) scaling the window fills the monitor instead of leaving gaps or straddling the bezel on a dual setup. 100% scaling is unchanged.
- **Builder force-field compatibility warning:** force-field validation now checks the selected water, protein, and lipid force fields independently of the rest of the form, so untested or unknown combinations show their warning even before a PDB file is loaded.
- **UI text selection:** disabled accidental text selection and I-beam cursors across UI chrome while keeping inputs, textareas, code/log blocks, and error notices selectable.
- **Centered dialogs:** Visualize dialogs (rename chain, rename/renumber residues, delete atoms, transform, custom selection) now open in the center of the window instead of the top-left corner.
- **Animation easing & fade dialogs theme:** the animation easing and fade in/out editors now follow the light/dark theme, including their curve charts, and applying animation frames or easing presets no longer overrides the active light/dark app theme.
- **Light theme overlays:** loading overlays (Download PDB / structure loading, view restore, auto-generate representations, updating the view, animation export), the edit-mode panel and atom info strip, measurement and processing hints, the animation timeline menus and keyframe rename dialog, and the Analysis plot busy indicator now follow the light theme instead of always rendering dark.
- **Builder ligand preview theme:** ligand 2D pictures on the Builder tab follow the light/dark theme, and status badges such as **Pending** stay readable in the light theme.
- **Sequence viewer alignment:** missing residues are shown as hyphens so one-letter codes line up across chains.
- **Animation safe area:** the guide overlay mutes the area outside the export frame in the dark theme, matching the light theme. The wash stays on the 3D view and no longer covers the timeline, sequence bar, or Representations panel.
- **Delete atoms and auto-generate:** removing atoms or auto-generating representations keeps the current camera, zoom, and orientation.
- **Animation labels:** saving a keyframe keeps the label, including a label added before the first key or while a representation track is selected.
- **Animation labels:** size, opacity, padding, rounding, color, and lift now blend between keyframes. Measurement chips use the same blend.
- **Animation and image export:** saving waits until every representation is ready, so a frame no longer misses a surface or cartoon that is still being built.
- **Animation trajectories:** between two keyframes the trajectory now plays through the frames in between, forwards or backwards, instead of jumping from the first to the last. Playback with **Traj smooth** is also faster.
- **Trajectory, one frame back:** stepping back a single frame now always moves the atoms.

## [1.0.16] - 2026-10-30

### Changed

- **API requirement:** the app requires gatewizard **>= 1.0.57**.
- **Desktop GROMACS:** the embedded micromamba install asks for conda-forge `gromacs>=2023` (and rejects builds older than 2022). A previous freeze could install 2019.6, which cannot read many current `.tpr` files. Relaunch the app so the runtime re-syncs.
- **Visualize Open menu:** Structure… no longer says “(PDB / CIF)”; hover lists the supported formats. **Coordinates only…** opens the same files without auto-using a same-stem companion topology. **With topology…** hover notes `.tpr` and Amber restart coordinates.
- **README:** MemPrO is listed with the other `[full]` packages. The membrane-builder line points at the lipid catalog instead of repeating the counts. Install, SSH cluster setup, display GPU notes, and development steps point at the API docs and CONTRIBUTING instead of duplicating them.
- **Settings → Clusters:** the SSH key hint opens the user-guide section for generating an identity file.

### Added

- **Visualize Trajectory…:** drag ⠿ to reorder multiple trajectory files before Load so they concatenate in the order you choose (same live-reorder as Analysis / Fix PBC).
- **Tools → Fix PBC:** choose the `gmx` or `cpptraj` executable from discovered installs (or a custom path), like Equilibration. GROMACS candidates are listed newest first.
- **Visualize Open formats:** Open structure accepts GROMACS `.gro`, MOL2, SDF/SD, XYZ, and Amber `.inpcrd` / `.rst7` coordinates. Open topology accepts GROMACS `.tpr` (with PRMTOP / PARM7 / PSF / TOP). Same-stem `.tpr` next to a `.gro` is auto-detected like `.prmtop` next to a PDB. Multi-molecule SDF opens the entry picker; MOL2 / SDF bond orders come from RDKit when available. Amber restarts require a topology (Open → topology + coordinates).
- **Visualize Maestro properties:** Glide, MM/GBSA, IFD / Prime, and other connection-table scores open with the poses. The entry picker and each structure row name the score (for example `MMGBSA ΔG bind  −42.30 kcal/mol`). Auto picks MMGBSA ΔG bind, then docking score, Glide gscore, Prime energy, or the first other real; **Show score** in the picker and **Score** on the Representations bar change that property and remember the choice. With several Maestro files open, only the group that holds the active structure is highlighted yellow; ↑ / ↓ reorder poses in that group alone. Auto-generate still builds representations for the active structure only. Values stay in memory and are re-read from the `.mae` / `.maegz` when a viewpoint or animation is opened; they are not written into those files. Reading uses `gatewizard.tools.maestro` when that module is installed.
- **Visualize:** a prepared PDB that still has hydrogens, and no topology, shows double and triple bonds. Standard residues take their orders from the residue name; ligands and cofactors are perceived one residue at a time. Orders are cached in `name.bonds.json` beside the PDB and refreshed when the PDB is newer.

### Fixed

- **Visualize animation:** representation keyframes line up with the camera key at the same time. The track-list scrollbar was drawing those dots a little earlier.

## [1.0.15] - 2026-10-25

### Added

- **Builder tooltips:** Pre-oriented, Add bulk salt, the salt concentration, and Parametrize with tleap explain the choice on hover.
- **Ligand timeout:** each ligand and free molecule can limit antechamber. The box starts unchecked, so parametrization waits until antechamber finishes. The request omits that limit when the installed GateWizard package has no `timeout` argument.
- **Section help:** Preparation, Builder, Equilibration, Tools, and Analysis explain a choice from an info button and open the matching user-guide heading. Equilibration’s compute target uses those same buttons. Builder checks the structure when the PDB is loaded and no longer asks for Validate Inputs.
- **Contributing:** `CONTRIBUTING.md` explains how to run the app, which tests to run, and where to report bugs. The README links to it.
- **Code of conduct:** `CODE_OF_CONDUCT.md` is the Contributor Covenant. Reports go to gatewizard.project@gmail.com.
- **Pull requests:** `.github/pull_request_template.md` asks for a summary, the related issue, and the test checklist.
- **Preparation disulfides:** Detect bonds draws each pair on the structure. The cysteines are ball-and-stick, and the sulfur–sulfur bond is included. No bonds leaves the view unchanged.
- **Visualize animation:** camera, structure motion, and representation style each have their own keys. Color, material, size, and a representation-type crossfade follow the style keys. Background, lights, shadows, depth of field, and depth cueing are saved on the camera key and follow its easing. Capture, save, load, and export sit on the timeline, and Ctrl+click selects several keys to move or delete together.

### Changed

- **Builder output folder:** a folder that already has a build is not renamed. Generate stays off until Re-run or the next numbered name (`02_build_name_2`).
- **Builder salt:** Add bulk salt no longer rejects concentrations above 2 M. Packmol-memgen `--saltcon` has no such cap. A negative value is still rejected.
- **Builder:** the button that launches a generated job is **Build system**. The Builder page no longer calls that step preparation.
- **MemPrO:** the Linux and macOS installer uses the CPU package `mempro` ≥ 0.3.1 from `gatewizard[full]`. The orientation panel shows CPU count and seed with the existing fields, and the other 0.3 options under Advanced settings. GPU stays off until JAX can see a GPU. GPU install opens the installation page.
- **API requirement:** the app requires gatewizard **>= 1.0.56**.
- **Documentation and Visualize menus:** the book icon lists the user guide and the matching API pages. Open, Select, Transform, and Tools on Visualize open on a click and close the menu that was already open.
- **Animation timeline:** − and + change the timeline width, and the top edge sets how many representation rows stay visible. Each easing type has its own bar color. The easing and fade cards open on the right and can be dragged.

### Fixed

- **Analysis help:** the Structural Options note follows the selected analysis. Its documentation menu lists the user guide for that analysis and an API page for RMSD, RMSF, distance, radius of gyration, membrane thickness, area per lipid, and titration.
- **Sequence and structure checker:** Amber names such as GLH, ASH, and CYX stay in the sequence instead of looking like missing residues. Potassium (`K+`) and chloride (`Cl-`) are ions, so nearby copies are not alternate conformations. Clicking a finding highlights those atoms and centers the camera, including when the view was opened with a topology.
- **Preparation:** the 3D view stays up after Run PropKa when the target pH was typed in. The status bar no longer crashes on that pH. Target pH shows one decimal, such as 7.0.
- **Structure checker:** closing the panel removes the yellow highlight from the finding you clicked.
- **Title bar:** minimize, maximize, and close stay on the right when the interface scale is above 100%. The working-directory path shrinks to make room.
- **Visualize delete and MemPro:** deleting a molecule removes the representation that contained only those atoms, and the yellow selection of those atoms. Saving the structure under a new PDB name updates the name MemPro shows for the active structure. Opening MemPro lists a finished orientation only while its result PDBs are still on disk.
- **macOS working directory:** a launch folder of `/` leaves the working directory empty. Run PropKa asks for a folder you can write in instead of creating `01_preparation_*` at the filesystem root.
- **Equilibration production card:** NPAT shows that the surface area is held constant. NPgT keeps the surface-tension target in dyn/cm. Switching the sidebar ensemble between those two updates the Production card.
- **Selection mode:** hovering a chain or residue keeps the same highlight while the pointer stays on that group, and atom picking skips atoms far from the pointer. A cartoon or tube turns yellow by recoloring the ribbon, and a long chain does not add a second ball-and-stick model. Deleting the selection asks in the page instead of a system dialog.
- **Hidden 3D views:** leaving Preparation removes the PropKa 3D view. Visualize keeps its camera, zoom, and representations. The PropKa tube is a lighter preview. An empty PropKa view says when the file has no protein tube.
- **Runtime startup:** AmberTools 26.0 already in the environment is recognized, so a later launch says it is verifying AmberTools and Amber reduce. Installing is shown only when a package is missing.

## [1.0.14] - 2026-10-19

### Changed

- **License:** the repository is MIT. The copyright line names the people in `contributors.yml`.
- **Dependencies:** the README lists gemmi, freud-analysis, PDBFixer, bioconda `reduce`, Paramiko, Biopython, SciPy, and Biotite. The embedded AmberTools pin is 26.
- **Manual:** the README links to the GateWizard manual PDF in the API repository. `contributors.yml` lists the people included in that manual.
- **MemPrO:** the Linux installer and `releases/versions.json` pin GitHub release `v0.2.0`.
- **Ligand charges:** each ligand and free molecule can use GAFF or GAFF2 with ABCG2 or AM1-BCC. The default is GAFF2 with ABCG2. GAFF2 with AM1-BCC, and GAFF with ABCG2, show Amber's warning before parametrization.
- **Working directory:** opening the app from a terminal fills the top-bar working directory with that console folder. `npm run dev` uses the folder where npm was started. A desktop launch leaves the field empty.
- **Visualize toolbar:** the sequence button shows amino-acid letters in two short rows. The minimize button shows an arrow dropping into an energy well. Its settings control is a corner wedge that follows the button's rounded corner and turns blue on hover.
- **Preparation alternate conformations:** Prepare keeps the higher-occupancy alternate conformation of each residue, including ligands, waters, and other molecules. The checkbox is on by default. Turning it off leaves the choice to pdb4amber, which keeps the first copy of each atom. The hover text recommends choosing conformations on the Visualize page when the assignment matters. Visualize sends the residue name with the chosen letter. An mmCIF file writes every altLoc, for protein and hetero atoms, into the PDB that Visualize opens. The structure checker also lists atoms that overlap and have no altLoc letter, including two copies of one ligand in the same site. Ticking one letter draws only that pose. A ligand with no altLoc letter is split by repeated atom name, first copy then second, and the tick keeps one copy. The ligand van der Waals view hides the other pose while the tick is on. Ticking both draws both, with the more likely pose in yellow.
- **Equilibration:** the testing-protocol notice is gone from the equilibration page. The protocol panel shows the stages.
- **Sequence bar:** Visualize can show the protein sequence by chain, and the bar has its own Close button. Each click adds a residue and shows it as licorice; clicking that residue again removes only that one, and dragging adds the range. Right-click adds another representation. Click a gap, or **Fill short gaps**, to choose SEQRES or type a sequence in a menu over the viewer. Preparation has the same **Fill short gaps (1–6 residues)** checkbox. A filled PDB whose HETATM serial has five digits still opens.
- **Minimize selection:** the Representations toolbar can minimize the residues, atoms, or molecule already selected. The icon runs the last settings, and a new session starts at 50 steps. A mark on the corner sets the step count, convergence, and an RMSD cap without starting a run. Hovering the icon, and the result, say this is a raw minimization meant to fix clashes by hand and not a stable energy minimum. Unrecognized selected molecules are relaxed sterically. The result is a new structure named `minimized [001]` from the written PDB (`name_min_001.pdb`, then `name_min_002.pdb` in a `minimized` folder), and the original stays. Success and failure open in a closeable window and a toast. While auto-generate, minimize, or apply-representations is running, that note sits on one line under the icon row. A click on points, van der Waals, ball-and-stick, or licorice wins over a cartoon or tube in front of it. A view filter accepts `index`, including a list or a range. The Representations header shows how many atoms are selected, including residues chosen on the sequence bar. Selected atoms are drawn yellow, including ions. Potassium and the other Amber monoatomic ions can be minimized. Every other atom stays fixed.
- **Lipid list:** the Builder leaflet menu lists the packmol-memgen catalog (version 2025.1.29). GateWizard supports 4028 atomistic lipids. A Lipid_ext row is marked in the list; the API parametrizes those 3770 lipids with PACKMOL-Memgen's Lipid_ext library on top of lipid21 or lipid17. Those parameters are not part of Amber's lipid21.lib. The catalog lists 4055 names; the 27 SIRAH lipids are coarse-grained and are not supported. Opening a lipid field shows a search row, then a numbered list with columns for the catalog number, residue name, charge, Lipid_ext, and chemical name. The header shows how many lipids this version includes. Scrolling that open list moves through the lipids. The closed field shows a shortened chemical name and, for an extension lipid, Lipid_ext.
- **Open a large PDB:** a membrane system whose atom serial passes 99,999 or whose residue number passes 9,999 is rewritten to hybrid-36 before it is read. Packmol and tleap write those numbers in the old columns, which made a coordinate field the text `6 104.47`. A negative coordinate written flush against the previous number (`46.591-107.358`) is split before it is read. A serial past 99,999 that is written against the atom name (`100044C110`) is split the same way. The earlier hybrid-36 path only covered mmCIF files such as 5GOA.
- **Save figure:** changing the width, height, or quality no longer shifts the camera or the depth-of-field focus. Depth of field keeps the same colors as the view with it off. Quality 2× is the default: the picture is drawn at twice the size and saved at the width and height set. Quality runs from 1× to 5×. That width, height, and quality stay for the session, and they are stored in the view file and in the animation export frame.
- **Versions & updates:** under WSL, Settings shows the WSL version and the Ubuntu release. It also shows the installed app size and the size of the embedded micromamba environment (`~/.config/gatewizard-gui/mamba-env` on Linux).
- **WSL install:** the Linux `.deb` and launcher refuse Ubuntu older than 24.04 when running under WSL. Native Ubuntu 22.04 is unchanged. The `.deb` checks ALSA, GTK, the other Electron libraries, and a C compiler (`cc`) before unpacking. If any are missing, it prints `sudo apt update` and one package install line, including `build-essential` when `cc` is absent, instead of failing midway through the first Python install or letting a stale Ubuntu index 404. The Linux package reuses one session bus and no longer kills the first-launch install when the GPU process exits. `apt purge gatewizard-gui-linux` deletes `~/.config/gatewizard-gui` for the user who ran sudo, including the embedded micromamba environment `mamba-env`. `apt remove` leaves that directory. Purge does not remove a separate conda env or system libraries such as ALSA and GTK.
- **Analysis titration plot:** Y units are hidden, because angstroms and nanometers do not apply to this figure. New plots start from a tighter default layout. Panel C can hide the legend border, and line style applies to the axis edges and the curves.

### Fixed

- **Linux install:** an already installed `libdrm2` with two dpkg records no longer blocks the `.deb` or the desktop icon. One installed record is enough, including a second version or another architecture.
- **Linux uninstall:** `apt purge` no longer says the Python environment is still on disk and then deletes it. That note is only for `apt remove`. Purge deletes the environment and says so once.
- **Preparation hydrogens:** the embedded environment pins AmberTools 26 and installs `reduce` from bioconda. **Remove protein hydrogens** leaves those atoms out of the prepared PDB. Uncheck it to let `pdb4amber --reduce` write Amber hydrogens. Ligands keep their hydrogens either way.
- **Representations:** right-click Remove deletes every representation highlighted in the list, not only the row under the cursor.
- **Minimize selection:** minimizing a water (HOH), or another molecule Amber cannot build, keeps its bond lengths and the H–O–H angle. The hydrogens sit slightly farther out than a strict covalent cutoff, so they were treated as clashes and pushed off the oxygen.
- **Large membrane PDB:** a serial past 99,999 written against a chloride (`272291Cl-`) is read as `Cl-`. A digit-led atom name is kept only for hydrogens such as `1HG`. Builder jobs launched from the app use the same API rewrite before `pdb4amber`: residue columns stay aligned, disulfide bonds and the CRYST1 box are passed to tleap, and `system.pdb` stays readable for equilibration restraints.
- **Save PDB on a trajectory:** Save PDB writes the frame on the playhead as a single-model PDB. It no longer copies the whole trajectory file. The open trajectory stays loaded.
- **Visualize biological assembly:** building an assembly that contains heme iron no longer stops on a missing Fe radius. Auto-generate reads mmCIF files, including an assembly. Secondary structure is assigned on each subunit and copied onto `A1`, `A2`, and the other mates, instead of asking MDAnalysis to open the mmCIF. Copies keep names such as `A1` because a PDB chain column cannot separate them. Ions or waters that the operators pile onto one point are reported, and Build can drop the extras. Save PDB writes a real PDB, so reopening it does not report two different atom counts. A copy that was already saved with a `.pdb` name but is still mmCIF text opens as the assembly.
- **Analysis titration PNG:** the exported figure keeps the same label sizes as on screen, including the rotated Y-axis titles. Saving over a file that is already open no longer fails.
- **Visualize depth of field aliasing:** DoF now renders at full resolution (was 0.75×), keeps MSAA on the effect composer, softens CoC edges, and applies SMAA so bokeh rings and in-focus edges are much less jagged.
- **Visualize cartoon / tube + clip:** the clip wrapper no longer binds the Three group into `$state` (that remounted children and blanked cartoon/tube). Camera-slab clip planes follow the live viewer camera while orbiting.
- **Visualize custom selection (gear):** free-text Other selections edit as a draft — Apply / Enter commits; mid-typing no longer hits `/get-structure` (fixes 422 spam and sluggish arrow keys on long `bonded` expressions).
- **Visualize Apply representation:** progress dialog stays open while copying (count updates). Hidden source representations are cloned as hidden on targets so visibility matches across structures.
- **Visualize shadows:** Strength stays in Three.js’s valid 0–1 range (values above ~1 broke shadows). Softness maps to a milder PCF blur so high settings no longer look stippled.
- **Visualize depth cueing:** fog Strength was reversed (lower values fogged more of the molecule) and washed the whole structure. Depth cueing now uses DOF-style **Near** / **Far** (front stays lit; only the back fades), with **Fit to view**.
- **Visualize gear sliders:** range controls stay responsive while dragging the thumb; mouse-wheel over a slider no longer nudges the value on hover.
- **Linux launch Broken pipe spam:** on WSL, skip Chromium’s single-instance lock (it logs `process_singleton_posix.cc … Broken pipe` even on a clean start). On native Linux, clear dead `Singleton*` files before locking. The packaged Linux wrapper also filters those Chromium ERROR lines (and dbus / GPUCache noise) from stderr.
- **Visualize Representations toolbar:** icons shrink a little when the side panel is narrow, then wrap onto more rows instead of staying fixed-size on one cramped line.
- **Visualize PDB LINK bonds:** LINK records are matched by chain / residue / atom name (not residue number as serial). Metal coordination and other non-covalent LINKs are skipped by a Cartesian length check. Distance `guess_bonds` for ball-and-stick runs without PBC so CRYST1 does not create long unwrapped sticks (fixes fans on RCSB PDBs like 6RV2).
- **Visualize MemPro multi-structure:** the orientation panel lists every MemPro run (not only the latest), shows which structure each run belonged to, and lets you choose which loaded structure to Apply onto. Mismatch alerts name both the MemPro source and the apply target. Jobs are stored under `.mempro_jobs/` so one working directory can keep several calculations.
- **Visualize after MemPro / superimpose:** those writes leave a PDB without CONECT. Superimpose re-guesses bonds on reload. **Recalculate bonds** is on the structure row (link icon) and in the representation context menu when ball-and-stick / licorice stay empty. Labels and measurements on the moved structure keep their text and follow the new atom coordinates; they are no longer cleared for the whole scene.
- **Preparation ASH/GLH protons:** Prepare now applies Amber names (ASP→ASH, …) **before** the protein-only tleap completion. Completing on ASP and renaming afterward left ASH without HD2 when “Remove protein hydrogens” was off (reduce does not add that proton on an already-hydrogenated residue). Same templates packmol-memgen uses at final parametrization, without water or ions.
- **Visualize Transform Preview:** Preview now moves the structure on screen. The computed coordinates were stored but the representations still drew the old pose (Apply already wrote the atoms, so it looked fine).
- **Visualize animation WebM export:** encoding no longer sits on “Encoding WebM with FFmpeg…” after the PNG frames are written. VP9 was waiting for extra alt-ref frames (and on Electron, for stdin). Export now closes stdin and finishes the last frame.
- **Visualize Clear keyframes:** the confirm is in-app now. Native `confirm()` on WSLg/Electron was tearing down a GTK dialog and logging `GLib-GObject: instance has no handler with id`. The scene and keyframes were already clearing; only the console noise was from that dialog.
- **Visualize animation timeline:** clicking or dragging a time no longer clones every atom and does not re-seek the MD frame when nothing moved. Playback no longer waits for that apply before the next clock tick, so the playhead stays responsive.
- **Visualize Duplicate while playing:** copying a representation (for example lipids with Traj smooth) was an in-memory clone, but the new card could refetch structure data and the play path treated each copy as a new atom-index list. Gaussian + hydrogen restore then ran again every frame and the membrane stuttered. Duplicate now keeps the copied atoms/bonds and play reuses the same smooth buffer when the index set matches.
- **Visualize hitch from job folder scans:** Tools prune (`/scan-tools-jobs`) and the status-bar `/project-status` walk walked the working directory every 5 s even while Visualize was playing. Those pages stay mounted, so a WSL/OneDrive glob froze play and orbit. Tools now walks the disk only while that page is open (running cards still use `/job-status`). Status-bar folder scans pause entirely on Visualize (chips stay as last seen; 5 s / 15 s empty backoff resume on other pages). The footer RAM read is async (`powershell.exe` no longer blocks the UI thread) and keeps polling on Visualize every 5 s so orbit does not freeze. Routine 2xx poll lines are hidden in the backend console (`npm run dev` and packaged).
- **Status bar RAM:** The footer asks Windows through `powershell.exe` interop for installed RAM and available memory, then takes the larger total.
- **Visualize trajectory play (indexing):** Play stays disabled until the `.gwxyz` sidecar is finished **and** frames are in RAM or streaming is ready. A first click during a 2 GB copy looked locked because the UI thread was busy. Status shows Indexing, then Loading frames into RAM, then All frames in RAM. Space still explains why play is waiting.
- **Visualize trajectory play (large cache):** a ~2 GB DCD (about 97k atoms × 2000 frames) unpacks to ~2.2 GiB of float32 xyz. Loading that in one Electron IPC hit the ~2 GiB clone limit and aborted play. Sidecar reads now go in 256 MiB slices and yield between chunks so the window stays responsive. A failed cache read is shown next to the slider.
- **Visualize cartoon helix lighting:** the play-path skin first wrote ellipse-offset normals (a dark thread down each helix), then left frame-0 normals in place. Vertices followed the movie and hemisphere / directional lights shaded the stale normals, so the same helices flickered on the same frames. Play now rebuilds face-averaged normals after moving the ribbon (same as the original mesh).
- **Visualize trajectory play (ball-and-stick / licorice):** those styles now follow the play clock like vdW, cartoon, and tube. Licorice sticks were still reading the frame-0 atom objects, so caps moved and bonds did not.
- **Visualize trajectory surface:** Play does not remesh the organic surface (too heavy for 30 fps). Starting play with a visible Surface representation asks first; the last built skin stays on screen. Pause or export an image to rebuild it at the current frame.
- **Visualize trajectory lipids (vdW):** rotating the camera no longer hides a lipid cloud (for example resname PC) when the protein sits at the origin. Instanced spheres used a 1 Å bounding sphere, so the whole representation was culled as soon as the origin left the view.
- **Visualize trajectory play (points of all):** play no longer rebuilds the Visualize page every frame. The slider and GPU buffers follow a play clock, so a solvated points view stays in step with auto-generated cartoon / lipids.
- **Visualize RCSB download:** The download of PDB 5GOA failed because RCSB does not publish a legacy `.pdb` for it (105,072 atoms, past the 99,999 PDB serial limit) and the downloader only requested `.pdb`. The download now uses the PDB file when RCSB publishes one, and otherwise downloads the mmCIF and writes a PDB with hybrid-36 atom serials that the viewer can open. Residue numbers stay the author numbers when a new chain starts again at a low number. Opening a local `.cif` / `.mmcif` uses the same conversion.
- **Visualize trajectory play (points):** playing no longer rebuilds the point geometry every frame, which zeroed the color buffer and drew the atoms black. A cache read that still names the in-progress `.gwxyz.part` file also tries the finished `.gwxyz` after the extract renames it.
- **Visualize large structures:** a static entry over 80,000 atoms (5GOA) is drawn. A heavy style of trajectory `all` (vdW, ball-and-stick, cartoon) still stays empty above 80,000 atoms. The default points view of a trajectory is drawn, including a solvated PSF/DCD. Clearing the view used to assign a new empty list on every update, which exceeded Svelte’s update depth and left every representation blank.
- **Visualize bonds after mutation:** applying a rotamer reloads the new PDB with guessed bonds. A ball-and-stick or licorice view of one residue no longer stays disconnected when the parent structure was saved without CONECT records.
- **Visualize representation selection:** a ball-and-stick view of a single-bond residue (`protein and resid xx` i.e. after mutating that residue) no longer rewrites its bonds on every update. That loop exceeded Svelte’s update depth and crashed the window.
- **Visualize animation close:** leaving Animate no longer clones representation rows, which used to retrigger `/get-structure` on every card (stuck yellow spinners) and block Align / RMSD. Hidden representations stay hidden (eye state is written into keyframes from the playhead forward). `/get-structure` on a DCD/XTC + topology reads **frame 0 only** (PRMTOP/PSF have no coordinates by themselves).
- **Visualize Align / RMSD:** an applied alignment (selection, reference frame, and apply flag) is stored on the trajectory and in viewpoint / animation files, then restored after the sidecar is ready so the movie stays aligned.
- **Visualize Traj play:** wrapping waters/ions stay in the unit cell during Play (same as the frame slider and VMD). Min-image is only used to blend neighboring frames for Traj smooth, not accumulated across the movie.
- **Visualize trajectory overlays:** labels, measurements (canvas + panel values), in-progress picks, edit gizmo, center-view, and DOF focus follow atom coordinates as the trajectory plays. Representations can **Update each frame** so `byres` / `prop y < 0` clips keep whole residues as lipids move.
- **Visualize custom selections on a trajectory:** changing Other / MDAnalysis text no longer re-opens the DCD through `/get-structure` (that blocked the backend on large PRMTOP systems and left the yellow spinner up). Topology selections (`protein and resid 1`, `byres`, …) subset the already-loaded atoms in the client. New representations no longer attach every atom of a solvated trajectory (that cloned hundreds of thousands of objects and crashed the Electron renderer). Instance styles read packed xyz instead of cloning per frame.
- **Visualize interactive pick:** residue / atom / chain select uses camera-space depth so the front face wins. NDC z was flattened by the large far plane, so the first overlapping hit (often the hidden back residue) was kept.
- **Visualize Save Image:** PNG export now composites atom labels and measurements (same overlay as animation frames). Previously only the WebGL canvas was written.
- **Visualize Open view labels:** labels on a second structure were looked up on the first structure’s atom indices and never landed on the residue labeled. Restore now uses `structureId`, or the residue name in the chip text when he file is older.
- **Preparation without Amber `reduce`:** Prepare no longer dies with `FileNotFoundError: reduce`. CONECT/LINK serial warnings (ions, ligands) are dropped first. If `reduce` is missing, hydrogens from tleap stay and `pdb4amber` runs without `--reduce`.
- **Preparation keep original numbers:** Prepare now passes the loaded PDB as the original for restore, so tleap/pdb4amber cannot leave protein as one blank chain numbered 1–N.

### Added

- **Visualize structure checker:** Tools → **Structure checker…** reports missing heavy atoms, residue gaps, backbone breaks, alternate conformations, and protein chains that differ. Alternate conformations are listed once per residue. Both letters can be shown together: the most likely conformation uses yellow carbons, and the other keeps gray carbons. Sticks stay inside one letter, so the two conformations are not bonded to each other. Clicking the residue card shows that pair. **Apply** keeps the most likely letter while it is checked, or the one letter left checked. Clicking a row, including a note under Other, draws that residue, ligand, or flanking pair as a temporary licorice and centers the view on it. **Keep representation** leaves that licorice in the representations list. Another click replaces the temporary one. **Keep most probable** asks before it puts every residue back on its most likely letter and leaves only that letter checked, because that replaces letters chosen by hand. **Apply** writes `{name}_checked.pdb` beside the original and reloads it. The original file stays unchanged.
- **Visualize biological assembly:** Tools → **Build assembly…** reads the operators in the original PDB or mmCIF and loads the oligomer or capsid as a new structure. The asymmetric unit stays loaded. Large assemblies ask for confirmation before they are built. Crystal waters are left out unless requested.
- **Analysis titration:** structural type Titration runs PropKa on one PDB, with no topology or trajectory. The figure shows pKa values, protonation fractions, and titration curves. Target pH, which residues appear, and colors are editable, and the result stays in the analysis session. Disulfide cysteines are left out of the pKa and fraction panels, with a short note that PropKa’s 99.99 on those bridges is a placeholder, not a titration pKa.
- **Analysis custom outside legend:** Side includes Custom. X and Y are percent from the top-left of the figure, and the legend can be dragged there. Publication PNG uses the same position.
- **Analysis energetic plot settings:** a Property picker chooses which log the settings edit. Y tick count, decimals, and step can differ per cell; X ticks stay shared across the mosaic. Line color can be typed as well as picked.
- **Visualize center on visible:** structure-row focus icon frames the camera on that structure’s visible representations (drawn coords). Toolbar reset still frames the whole active structure and restores the home orbit.
- **Visualize representation clip:** gear **Clip** hard-cuts one representation (camera slab or world X/Y/Z Near/Far). Independent of global depth cueing. Saved in viewpoints and animation keyframes; Near/Far interpolate.
- **Visualize scene lighting:** Scene rendering gains **Follow camera** (default, stable shading while orbiting) vs **Fixed in world** lights, per-light and ambient colors, hemisphere sky/ground (unchanged), optional **depth cueing** (Near/Far fog), and optional soft **shadows** (strength 0–1, separate softness). World mode shows draggable L1/L2… markers in the viewport; **Reset lights around structure** places key/fill around the current framing. Save view and animation keyframes store the full scene, including session **light/dark theme**.
- **Visualize Maestro / multi-MODEL open:** the entry picker opens right away with a “Reading Maestro file…” spinner while the file is inspected, then shows the CT/MODEL list. Imports land in one outer Representations group named after the source file, and entry labels use `title/CT/model · filename` (entry first).
- **Visualize structure collapse:** Maestro / multi-MODEL opens with every structure row collapsed. Viewpoint and animation files store each structure’s collapsed/expanded state. Workspace header gains ▾/▸ **Collapse all** / **Expand all** next to Hide/Show everything. Structure right-click menu adds **Collapse** / **Expand** for the current selection.
- **Visualize structure row icons:** **Recalculate bonds** and **Duplicate** use the link and copy icons on the structure row (replacing the old `B+` / `dup` text).
- **Settings → Shortcuts:** list of app, Visualize, and animation keys (zoom, window PNG, trajectory play, selection, gizmo undo, timeline delete).
- **Preparation complete atoms:** Prepare fills missing protein heavy atoms (Amber templates) and adds hydrogens (`pdb4amber --reduce` when the Amber `reduce` binary is present) before writing the protonated PDB. Missing loop residues are still not built. Ligands / water / ions are unchanged.
- **Visualize pick after Preparation:** the Preparation 3D preview no longer overwrites the Visualize camera/renderer handles, so residue / atom pick after switching back hits the atoms you see.
- **Preparation keep residue numbers:** Prepare can restore the input residue numbers and chain IDs after PropKa + pdb4amber (default on). Uncheck for sequential Amber numbering. New ACE/NME caps use N-terminus − 1 (residue 0 when the chain starts at 1) and C-terminus + 1. The GUI calls `PreparationManager.run_pdb4amber_with_cap_fix(..., preserve_residue_numbers=…)`.
- **Visualize Superimpose:** Tools → **Superimpose…** can pair several protein chains (A→A, A→B, …) and compute one rigid fit from all those Cα matches. An optional MDAnalysis **Fit selection** (or Backbone / Cα / Protein presets) limits which atoms are used for the fit; the whole mobile structure still moves. After a fit the panel reports overall RMSD and per-pair RMSD. The reference stays fixed. The dialog opens with same-letter pairs filled. **Add pair**, **Remove**, and **Pair matching IDs** edit the list.
- **Visualize zoom:** Ctrl + scroll zooms in smaller steps. Plain scroll is unchanged. Ctrl + scroll does not zoom the window.
- **Visualize Save Image:** opens a figure dialog (width, height, 1–4× scale, transparent PNG). A yellow frame on the viewport shows the exported crop (same as the animation safe area). The viewport background is cleared only for that capture, then restored.
- **Visualize animation export:** **Transparent background** writes alpha PNG frames. Format is limited to GIF, WebM, or PNG frames (MP4 and MOV stay opaque). GIF reserves a transparent palette; WebM VP9 keeps the alpha channel.
- **Visualize animation timeline:** Time (s) and Frame jump fields move the playhead (animation FPS, not MD frames). Delete / Backspace, the trash control, and playhead right-click remove the keyframe under the arrow. **Clear** / **Clear keyframes…** wipes all keyframes and keeps duration and FPS.
- **Visualize Traj smooth hydrogens:** after the Cartesian blend, hydrogens are placed back on their bonded heavy atoms (averaged C–H direction and length) so lipid tails stay fat. Each representation has **Restore hydrogens** (on by default). Turn it off for a VMD-style XYZ-only average. The flag is stored in viewpoints and animation keyframes.
- **Status bar RAM:** the footer shows the user computer’s physical memory as used / total and available (for example `RAM 12.4 / 16.0 GB · 3.6 free`). Under WSL it reads the Windows host, not the 8 GiB guest. Updates every 5 s (including on Visualize); muted red when available is under 2 GB.
- **Settings → Visualize:** **Load all frames into RAM up to** (0–16 GiB, 0 = always stream) and **Streaming cache** (64 MiB–2 GiB). Used the next time a trajectory is opened.
- **Visualize merge structures:** Ctrl+click two or more structures, then right-click **Merge structures** or use Tools → **Merge structures**. They are written, in panel order, into one new PDB. The originals stay loaded. The same chain letter is kept when the pieces are different kinds of residue (a protein and the ions on that chain). A second copy of the same protein, nucleic acid, ion, or ligand on that chain is refused.
- **Visualize Select on one structure:** Atom, residue, chain, and molecule selection, including the yellow outline and Rename chain, stay on the active structure. A second split or duplicate with the same chain id is no longer selected with it. Choosing a representation group first makes that structure the one Select edits.
- **Visualize duplicate structure:** the structure header copy icon (and the right-click menu) copies the loaded structure, including the coordinates on screen, into a new entry with its own PDB. The original stays loaded. Each copy can be chain-renamed, superimposed, and saved with **Save PDB** on its own.
- **Visualize mutator:** Tools → **Mutate residue…** lists Dunbrack rotamers from pyMUT’s full `rotamers.lib` with probability and a relative heavy-atom van der Waals score, previews the side chain, and writes the chosen rotamer. The panel names the residue currently at that chain and number and the target amino acid in three-letter and one-letter notation (for example Ile (ILE, I) 60 chain A → Thr (THR, T)). Choosing a residue centers and zooms the camera on it and shows that residue as ball-and-stick. Backbone atoms are not moved. A trajectory uses frame 0, not the movie.
- **Visualize split chain and superimpose:** Tools → **Split chain…** copies one chain (ligands included) into a new structure and leaves the original loaded. Tools → **Superimpose…** uses Biotite sequence-guided superposition on one or more chain pairs and moves every atom of the mobile structure. The reference stays fixed. Fewer than three sequence anchors on a pair leaves coordinates unchanged.
- **Visualize trajectories:** Open ▾ → **Trajectory…** loads one topology plus one or more DCD/XTC/TRR/NC/MDCRD (or multi-model PDB) files with per-file stride. A packed `.gwxyz` sidecar is built once (logical frames only); play loads all frames into RAM when that file is ≤ 4 GiB (1.5 GiB when the browser reports under 8 GB of memory), otherwise streams slices from disk. Play is a 30 fps clock (Space / ← →). Tools → **Align / RMSD…** Kabsch-fits a selection from the sidecar (same Analysis presets) and plots RMSD. Each representation has its own **Traj smooth** (0–8). Viewpoint v4 and animation v7 persist the paths, stride, playhead, and per-view smooth level. Auto-generate and cartoon SS use the topology (not the DCD).
- **Visualize Surface representation:** continuous organic skin (Gaussian metaballs + marching cubes) with **Source** (Atoms/vdW or Backbone/SS), **Inflate**, and **Smooth** (finer voxel sampling 0–8). Backbone mode uses Cα probes with helix/sheet/coil radii. Shares Quality, Opacity, materials/Goodsell/glow; saved in viewpoints and animation keyframes.
- **Visualize Opacity:** shared **Opacity** slider on every representation (0–1). Animation fade-in/out multiplies this base alpha so fades still work with translucent styles.
- **Visualize Licorice representation:** split-colored sticks (no atom spheres) with the same multi-bond expansion as ball-and-stick; gear **Bond width** and **Show multiple bonds**.
- **Visualize Representations panel:** drag wider (up to ~560px) so long Maestro / multi-MODEL labels are readable; full name on hover.
- **Visualize multi-structure load:** Maestro / multi-MODEL imports load cache PDBs with bounded concurrency (2), deferred bond guessing, deferred XYZ base snapshots, one workspace commit, and all structure rows collapsed for a lighter panel.
- **Visualize Apply reps to all:** structure header action replaces other structures’ representations with this structure’s views (per-target selection resolve; skips empty matches on heterogeneous CTs).
- **Visualize multi-structure workspace:** Open can multi-select PDB/CIF files and **append** without clearing. Maestro `.mae`/`.maegz` and multi-MODEL PDBs open an entry picker; each CT/MODEL becomes its own structure group. Representations dock is Structure → component → representation; Clear workspace / Remove structure available. Viewpoint (v2) and animation (v5) files store `structures[]` and per-view `structureId` (older files migrate).
- **Visualize Apply representation:** clone a representation’s selection/style onto other loaded structures (skips empty matches).
- **Visualize multiple bonds:** ball-and-stick draws parallel sticks for bond order 2/3 when present (Maestro import); **Show multiple bonds** toggle on the representation card.
- **Analysis Apply selection to all sets:** copies the current structural type’s selection snapshot (selection, reference, bilayer/APL fields for that type) onto every set without running.
- **Analysis options search:** left-sidebar search navigates to Plot Settings / Structural / Grid options controls and briefly pulse-highlights the target. Type groups (Stability / Geometry / Membrane) stay in the picker via a shared options catalog.
- **Analysis GridMAT-MD.pl:** APL method **GridMAT-MD.pl (external)** plus **GridMAT (GW, experimental)** and **VTMC (GW, experimental)** labels; optional jobs control for the Perl path (`GATEWIZARD_GRIDMAT_MD`).
- **Analysis FATSLiM Threads / Jobs:** when APL method is FATSLiM, sidebar exposes `fatslim_nthreads` and `fatslim_jobs` (prefer small threads 1–4 and more jobs for wall-clock). Clear install hint when the CLI is missing (`scripts/install_fatslim_env.sh` / `GATEWIZARD_FATSLIM`).
- **Analysis outside legend (Grid + Overlay):** place the legend Outside / Inside / None — manual curated entries (color, marker, label, reorder, show/hide), strip align (Start / Center / End), frame padding and minimum size, title font/gap, swatches, and border chrome. Panel letters sit in the padded gutter so they clear the outside strip; PNG/PDF export mirrors manual items.
- **Analysis reference bands:** Plot Settings → **Reference bands** next to reference lines — horizontal (Y min–max) or vertical (X min–max), fill color/opacity, back/front, optional border. Reference lines also gain opacity and back/front. On-screen charts and Pub PNG/PDF honor both.
- **Analysis RMSF:** **Prepare protein (unwrap + align)** (on by default; uses Align) makes the polymer whole across PBC before RMSF. Optional prep renum maps (`*_protonated_renum.txt` / `*_gatewizard_residue_mapping.txt` / `*gatewizard_to_original*`) remap topology residue ids → original PDB numbers (with set assignment and per-file enable); plots refresh immediately.
- **Analysis Radius of Gyration:** shows the same **Companion / Reference PDB** field as RMSD (shared path) so PSF/PRMTOP sets can reuse the RMSD reference for selection validation.
- **Builder peptide caps:** Detect lists FVA/FOR/ETA polymer caps separately from free ligands; **Parametrize caps** runs GAFF with head/tail libs into `peptide_cap_params/` and passes them into packmol-memgen / tleap. Caps are **auto-scanned when a PDB is selected** (shown above Ligand Parametrization), so users who skip free-ligand Detect still see ETA/FVA.
- **Analysis Grid options:** **Cells** count (1…cols×rows) to leave unused trailing squares out of a frame (e.g. 4×2 with 7 cells), and **Right** last-row align alongside Left / Center.
- **Settings → Appearance:** UI scale (80–150%, default **110%**). Startup uses this value; **Ctrl+=** / **Ctrl+Shift+=** zoom in, **Ctrl+-** zoom out, **Ctrl+0** resets to the Settings scale (not always 100%).
- **Analysis Run Analysis:** with multiple sets, the split-button menu can run the current set, all sets, or a checked subset (button label shows how many are selected).
- **Collapsible side panels:** Preparation, Builder, Equilibration, Tools, and Analysis left options panels (and Visualize’s right Representations panel) can be drag-resized. Drag past the minimum to collapse to a thin rail; click or drag the rail to restore at the default width. Re-clicking the active activity-bar icon toggles the panel. Width and collapsed state are remembered per page.
- **Visualize empty state:** when no structure is loaded, the viewer center shows a large muted GateWizard logo (theme-aware for light/dark) above a short hint to use **Open ▾**.
- **WSL D-Bus:** prefer the live default session bus at `/run/user/$UID/bus`; only start a private `gatewizard-bus` when that socket is missing. Never point Chromium at a dead `gatewizard-bus` socket (that caused packaged `.deb` launches to fail while `npm run dev` still worked).
- **Display GPU policy (WSL / Linux / macOS):** before Chromium starts, WSL hosts that have `/dev/dxg` and `libd3d12.so` get `GALLIUM_DRIVER=d3d12` (Ubuntu 26.04 Mesa otherwise stays on llvmpipe). Native Linux and macOS are left on their normal stacks. The app never writes `MESA_D3D12_DEFAULT_ADAPTER_NAME`. If the GPU process dies, that session relaunches once on SwiftShader; the next launch tries the GPU again. A leftover `gpu-policy.json` is deleted. Overrides: `GATEWIZARD_GPU_SAFE_MODE`, `GATEWIZARD_GALLIUM_DRIVER`, existing `GALLIUM_DRIVER`.
- **Linux Electron runtime libs:** the `.deb` now Depends on ALSA (`libasound2t64 | libasound2`) and the usual GTK/NSS packages (t64 names first for Ubuntu 24.04+ / 26.04). `npm run dev` and the packaged launcher check `ldd` before starting Chromium and print `apt` / `dnf` install commands (plus a zenity/kdialog dialog when a display is available) instead of `error while loading shared libraries: libasound.so.2`.
- **Analysis custom plot grid:** Overlay uses an ordered set list (add / up / down / remove). Custom grid is a session-persisted mosaic (columns × rows, gap, aspect, last-row align, legends, reference lines). Plot settings can target **All cells** or **This cell**; each square has a list button for that cell’s sets, draw order, and title. Line width/dash apply to structural and energetic plots. Live SVG matches publication PNG.
- **Analysis energetic overlay / custom grid:** Energetic uses its own Overlay / Grid toolbar (not structural `compareLayout`). Overlay is one chart of visible sets × checked properties. Grid is the same mosaic chrome; each cell picks sets, draw order, title, and properties. Unedited seed is one cell per property with all visible sets. Old sessions: `by_property` → grid seed, `by_set` → one-set-per-cell seed.
- **Analysis energetic Run:** auto-detects the engine from each set’s logs, analyzes every native property found, remaps names to a canonical list, and unions checkboxes across mixed NAMD / OpenMM / GROMACS / Amber sets.
- **Analysis RMSD reference PDB:** optional starting structure instead of Ref. frame. PDB/GRO files in the trajectory list are ignored when DCD/XTC files are present (they have no periodic box and were breaking membrane thickness).
- **Analysis area per lipid:** show/hide Average, Upper leaflet, and Lower leaflet on the plot (and publication PNG). CSV still stores all three.
- **Builder:** bilayer-only packing (uncheck **Include protein**, set **Membrane XY**) and **Free molecules** (`--solute` / `--solute_con`, optional in-membrane and protein distance). Protein+membrane jobs are unchanged.
- **Analysis area per lipid:** exclusion-aware Voronoi APL (**EVAPL**) — **Exclude selection** (default `protein`; also peptide, DNA, ligands). Occupants in the leaflet headgroup Z-range reduce mean APL instead of tiling the full box. (Default method is now **FATSLiM**; EVAPL remains available and is labeled experimental / not yet validated.)
- **Analysis:** **Cancel analysis** while a run is in progress (single set or all sets). The UI unblocks immediately and shows “Analysis cancelled” instead of a browser abort error.
- **Analysis trajectories:** per-file time offset (ns) accepts **four decimal places** (e.g. `200.1234`, `2000.1234`); inputs use `0.0001` step and a wider field.
- **Analysis run all sets:** skips hidden sets and sets missing trajectories/logs, then continues with every remaining set that has data (empty sets in between no longer stop the batch).
- **Settings → Clusters:** scans `~/.ssh` for readable private keys (`id_ed25519`, `id_rsa`, …) and lists them under **SSH identity file** — click a name to fill the field, or pick from autocomplete. Shows a short hint when no keys or no `~/.ssh` folder exists (see README → Cluster profiles).
- **Preparation / Builder / Equilibration output path:** folder browse button (same as Tools and Analysis) to choose a parent directory outside the top-bar working directory; path preview and “Use working directory” when a custom parent is set. Job scans include the custom parent so Progress / Builder cards still find those folders.
- **Equilibration progress cards:** each stage row shows its planned simulation time from the protocol (e.g. `(0.125 ns)` on pending stages, `(0.233 / 0.125 ns · …)` while running). The stages summary uses two lines — **Simulated** (accumulated so far) and **Protocol total** (full planned MD time for all stages).
- **Analysis export:** optional file name for CSV / SVG / PNG. PNG/SVG save every on-screen panel (overlay or separate sets). Pub PNG (matplotlib style) is on both Structural and Energetic and includes every visible set in the legend. Buttons show a spinner while writing.
- **Builder job cards:** Cancel while a preparation job is running (same pattern as Tools Fix PBC).
- **Builder job cards:** **Start** on generated (`not_started`) cards so older input folders can be run later; sidebar Start Preparation still targets the newest pending job.
- **Tools Fix PBC (GROMACS):** multi-check center/output index groups (merged server-side), Lipids preset, skip-cluster toggle, and job-card labels for effective center/output (`GW_CENTER = PA+PC+OL`).
- **Remote job dialog:** optional **GPU type** select from probed node/partition GRES. Writes `#SBATCH --gres=gpu:TYPE:N` when set; Any keeps `#SBATCH --gpus=N`. Stored in `execution.resources.gpu_type`.
- **Cluster profiles:** optional **Default job time limit** (`default_time_limit`, Slurm `#SBATCH -t`) used when opening Remote job for a new submit.

### Changed

- **Visualize trajectory RAM cap:** load-all now accepts sidecars up to 4 GiB (was 3 GiB). Machines that report under 8 GB of memory still stay at 1.5 GiB.
- **Visualize trajectory play:** `.gwxyz` sidecar + load-all (≤ 4 GiB, or 1.5 GiB when the browser reports under 8 GB of memory) or disk slices; instance representations (VDW / ball-stick / licorice / points) read a packed xyz buffer instead of cloning atoms each frame; cartoon/tube keep the ribbon mesh and rewrite Cα / O positions while playing.
- **Visualize trajectory play (points):** each frame copies one coordinate block to the GPU and does not rebuild the bounding sphere. Labels, measurements, and depth-of-field are left alone while they are off. A streaming prefetch reads a span of cache frames in one file open.
- **Visualize trajectory play (cartoon / lipids):** the protein ribbon keeps its mesh and only moves Cα / carbonyl O each frame, so it follows the slider with the lipids. Traj smooth blends only the atoms that visible views use. vdW spheres write instance matrices as floats.
- **Visualize trajectory keyframes:** if the camera/view did not move since the previous keyframe, the new segment is **linear** (constant MD play). If the camera moved, the segment keeps the default **Smooth out**.
- **Visualize Align / RMSD:** two actions — **Calculate RMSD** (unaligned versus the reference frame; trajectory unchanged) and **Align trajectory** (Kabsch on the fit selection, aligned RMSD, same rotation/translation applied to every atom). Fit runs on sidecar mobile atoms (NumPy Kabsch); affines return as packed binary.
- **Visualize ball-and-stick bonds:** sticks dig into atom spheres (~40%) so double/triple caps no longer sit flush on the surface.
- **Visualize Licorice:** continuous pipe always on between bonds. **Round terminal ends** toggles sphere caps on termini only (multi-bond termini get a small cap per stick, not one fat sphere). Double/triple sticks stay inside a single-bond envelope. Multi-bond offsets follow the **camera** (bond × view) so ring double bonds stay visible while orbiting. Shared Quality 1–5.

- **Visualize ball-and-stick bond color:** **Uniform** (color picker) or **By atom (split)** like licorice; atom/bond size sliders unchanged.
- **Visualize lighting defaults:** Ambient light power default is **1.40** (same as Hemisphere) for new sessions / resets; saved viewpoints keep their stored ambient value.
- **Visualize structure entry picker:** Maestro / multi-MODEL picker matches other app dialogs (theme-aware panel, outline buttons with hover, yellow **Load selected**).
- **Visualize structure show/hide:** eye toggle uses a separate hidden-id Set (like collapse) and memoized `viewAtoms`, so Three.js meshes stay warm — hide/show only flips `T.Group.visible` instead of rebuilding GPU geometry.
- **Visualize Representations groups:** Ctrl/Shift multi-select **structures** → one outer structure group; multi-select **representations** → nested groups under each structure. Right-click a selected row for **Create group** / **Show** / **Hide**. Double-click a group name to rename. Icon toolbar on group headers: eye toggle, ↑↓ reorder, dissolve. Persisted in **viewpoint v3** / **animation v6**.
- **Visualize Maestro viewpoint / animation save:** multi-CT entries store the original `.mae`/`.maegz` path + `ctIndex` (not ephemeral `structure_cache` PDBs) so Open view / Open animation rematerializes from the source file.
- **Visualize selection:** named **polar** preset and **∩ polar** button keep heavy atoms + H bonded to O/N/S (hide non-polar hydrogens); selections that use `bonded` force bond loading first.
- **Visualize Apply to…:** picker matches other app dialogs (theme, outline buttons, yellow **Apply**).

### Fixed

- **Visualize animation export:** “Preparing export…” no longer hangs — overwrite confirm runs before the overlay, the output folder is created in Electron (WSL/Windows path), and `frames/` is not fully listed (OneDrive). Trajectory frames are sought before each PNG, without invalidating the RAM cache.
- **Visualize Align / RMSD:** Kabsch used the transpose of the superposition rotation, so aligned backbone RMSD stayed several Å above Analysis (same selection). The fit now matches MDAnalysis `rms.rmsd(..., superposition=True)`. Align trajectory now applies the fit to every atom in the viewer (not plot-only). Calculate RMSD is a separate action and does not move the movie. Traj smooth blends the **aligned** frames (alignment is the live trajectory), not the raw movie plus one leftover transform.
- **Visualize trajectory play (WSL Electron):** sidecar slice reads no longer open a Windows `C:\…` path from a Linux Electron process (`ENOENT` on `.gwxyz`). `fs:readBinarySlice` tries `/mnt/<drive>/…` and `C:\…`; play uses the Linux cache path first so frames stop skipping.
- **Visualize renderer OOM:** raising the Electron V8 heap default to **4 GB** (`GATEWIZARD_MAX_OLD_SPACE_SIZE` override); deferring per-structure XYZ base snapshots until a transform/animation needs them; avoiding full atom-array clones in `viewAtoms` when coords are unchanged; expanding columnar `/get-structure` payloads in place; lowering multi-CT import concurrency; skipping a second full-structure fetch for `"all"` views on viewpoint/animation restore.
- **Visualize Maestro double bonds:** prefetched dense CONECT without bond orders no longer skips the sidecar merge pass; source triples are applied onto dense pairs; `/get-structure` returns sanitized bond-order triples; ball-stick rebuilds when expanded multi-stick count exceeds mesh capacity.
- **Visualize ball-stick reload loop:** small selections (few atoms/bonds) no longer densify forever after a successful fetch.
- **Visualize ball-and-stick bonds:** Maestro selected fetches keep bond endpoints in **global** atom index space (no local remap); sparse CONECT no longer blocks densify fetch when switching to ball-and-stick. Bond-order sidecars (`.bonds.json` / sibling SDF) are merged onto densified connectivity so double/triple sticks render; OpenBabel Maestro fallback also writes the sidecar when possible.
- **Analysis outside legend:** box width/height are true CSS _minimums_ (content can grow). Sessions that saved `1×1` no longer collapse the strip to a dot; load also treats mins < 8 px as auto.
- **Analysis FATSLiM notice:** sidebar probes `/analysis-fatslim-status` when FATSLiM is selected and shows a short install hint only if the CLI is missing (clone the **API** `gatewizard` repo — not the GUI install — then `scripts/install_fatslim_env.sh` / `docs/analysis.md`).
- **Analysis session load:** sessions that omit per-set `energeticOptions` (offline APL mosaics) no longer crash with `Cannot read properties of undefined (reading 'energeticEngine')`.
- **Analysis APL UI:** method blurb under the dropdown removed (details on hover); **Exclude atoms** is a clear label before the selection, with the longer explanation on hover.
- **Tools Fix PBC (GROMACS):** default **output** group is **System**, or the index group with the **most atoms** when System is missing — no longer the first listed group (often SOLU alone).
- **Builder output folder (gatewizard):** after parametrizing ligands or peptide caps into `02_build_*`, Generate Input reuses that same folder instead of creating a timestamped sibling that left GAFF params behind.
- **Builder ions / Visualize:** tleap neutralization uses the Builder cation/anion (not hardcoded Na+); `add_salt` is passed through to packmol; ion auto-detect groups Amber `Na+`/`K+`/`Cl-` under **ion** (case-insensitive). Neutralize ion selectors stay visible even when bulk salt is off. CPK **Na** color is orange (`#ff8c00`) so it is distinct from purple **K**.
- **Visualize bonds:** sparse PDB CONECT (common for peptides with HETATM polymer pieces) is densified with distance `guess_bonds` instead of treating any CONECT as complete; PDB LINK records are added as covalent bonds (intra-chain).
- **Visualize Open:** bilayer PDBs with Amber-style `Cl-` (or other ions) no longer fail with “vdw radii for types: Cl”. Bond guessing excludes ions and supplies Cl/Na/K/… radii; if guessing still fails, the structure loads without bonds instead of aborting.
- **Preparation PropKa (peptides):** empty editable protonation list no longer hides the structure viewer or blocks Prepare (e.g. gramicidin 1jno with only N+/C−). Shows a clear empty-state message + 3D. Soft notes when D-amino acids are present (PropKa ignores CCD D side-chain pKa).
- **Visualize / Prep representations:** D-aa and formyl/ethanolamine residues (FVA, DLE, DVA, ETA, …) fold into a single biopolymer view — labeled **Peptide** when D-aa/formyl/ETA are present, otherwise **Protein** — instead of separate `resname …` ligand views.
- **Visualize side panel:** Representations panel expands automatically after a successful structure load (stays collapsed on empty startup).
- **Run on cluster upload %:** submit NDJSON is excluded from GZip (same as Pull) so progress no longer freezes near ~2% until the window is resized; stream keepalives + a paint yield keep the spinner/% updating during prepare/rsync.
- **Analysis RMSD:** empty protein selections on lipid-only systems no longer produce a blank plot; the run fails with a clear message (selection checked on topology before trajectories load). Failed runs no longer auto-save the session (that was clearing the error banner).
- **Analysis Plot settings:** changing a set’s **Line color** updates the live plot (including mosaic cells). **Plot bg** respects **Apply settings → This cell** vs **All cells** instead of always painting every square.
- **Analysis custom grid:** with **Last incomplete row = Center**, filling the first cell of a short row no longer hides the other empty squares (they stay editable).
- **Job finish toasts:** the bottom-right cards shown when the app is unfocused and an analysis/job finishes use a solid theme-aware fill (separate from in-tab `gw-notice` cards).
- **Analysis plot tools:** Pan is off by default so page scroll works over charts; click **Pan** to enable (click again to turn off). Wheel zoom only runs when a plot tool is active.
- **Analysis light theme:** Reset view menu and grid-cell set picker (and OrderedSetChips) use light/dark styles instead of always-dark chrome.
- **Analysis light theme:** stats table set names and mean/std/min/max values use theme-aware text colors (no longer light gray on a white background).
- **Linux launcher:** the packaged `gatewizard-gui-linux` wrapper no longer embeds nested backticks in the D-Bus snippet (dash reported `Syntax error: Unterminated quoted string` and the app never started).
- **WSL display logs:** `write EPIPE` on a closed stderr socket no longer pops a stack of “A JavaScript error occurred in the main process” dialogs (clicking OK used to log again and open another).
- **Equilibration startup:** a Python-style `.lower()` call crashed on launch (`String(...).lower is not a function` in `isSidebarControlledStage`). Every page stays mounted, so that uncaught `$effect` error froze tab switching even if Equilibration was never opened.
- **Analysis Overlay/Grid:** clicking Grid or loading a session no longer freezes the app. Mosaic cells use padding-bottom instead of CSS `aspect-ratio` (Chromium could tight-loop layout in a flex + overflow pane). Chart-width observers no longer retrigger layout every frame.
- **Analysis custom grid:** set checkboxes hide or show series in mosaic cells (not only overlay). X/Y tick counts and the axis box apply to overlay and grid.
- **Tools Fix PBC:** Amber/NAMD/OpenMM default center is protein + bilayer. Loading a PSF/PDB no longer resets the field to protein-only; detected lipid residue names (e.g. POPC) replace the generic list when present.
- **Equilibration Progress:** Watch / Reload rediscover cluster jobs whose `equilibration_job.json` lost `mode` / `scheduler_job_id` (they used to stay **Ready** forever). Connect + Reload on a folder with `run_equilibration.slurm` queries Slurm by job name and restores remote status. After sbatch, the job JSON (with the Slurm id) is copied to the remote submit dir.
- **Equilibration:** bilayer-only / non-protein input omits protein backbone and sidechain restraint rows (and turns off protein COM). Generate Input Files matches the API so OpenMM no longer looks for `restraints/prot_pos.txt`.
- **Preparation / Builder output path preview:** with a working directory set but no PDB yet (so no folder name), the preview no longer says to set a working directory; it shows the placeholder path (or asks for a folder name). Preparation input is labeled **PDB file** and the browse dialog is PDB-only (PropKa/pdb4amber do not accept CIF/mmCIF/ENT). Preparation and Builder share the stacked PDB path + full-width select button layout.
- **Equilibration Pull progress:** bar and status line use the same byte ratio as the local/remote size ring; percent lives on the sync ring only. On-disk folder size drives progress so resumed pulls do not jump backward. **Cancel pull** on job cards and in the cluster dialog stops rsync without closing the app; shows “Pull cancelled” instead of a browser abort error. While pulling, the status line shows a spinner plus transfer rate (from rsync or measured from on-disk growth). Large trajectory files (e.g. DCD) now advance the bar while rsync’s temporary partial file is still growing, not only after the file finishes.
- **Analysis structural Pub PNG:** overlay y-limits use the full combined range of all series (e.g. area-per-lipid mean + upper/lower leaflets), not only the first series.
- **Analysis structural type switch:** switching RMSD ↔ membrane thickness / area per lipid shows a chart overlay and sidebar “Switching…” spinner again while headgroup detection and CSV hydrate run; stale plots are cleared immediately so the old chart is not left visible during the wait.
- **Analysis Pub PNG:** matplotlib export uses the headless Agg backend so backend logs no longer show Tk/Tcl errors on WSL (`main thread is not in main loop`, `Tcl_AsyncDelete`).
- **Analysis PNG/SVG export:** wait for chart SVGs to mount after plot remounts (spinner from click, notice if not ready) instead of failing silently.
- **Analysis structural Pub PNG:** full trajectory x-range per set in grid mode (no shared zoom x-limits); y-axis min/max from plot settings still apply.
- **Analysis energetic Pub PNG:** Overlay and custom-grid mosaics use the same PlotSpec fields as structural (`cols` / `rows` / `cell_aspect` / per-panel `series_keys` and label visibility). Live SVG matches publication PNG.
- **Equilibration cluster Connect / Run on cluster:** wait for inventory probe before Watching/runtime log sync; dialog reacts when probe finishes and can seed Resources from cached `last_probe`. Prevents empty partitions/nodes for 1–2 minutes when many remote jobs compete for SSH.
- **Analysis output folder:** clearing the left-panel name no longer forces `04_analysis` back into the field; the default stays as placeholder ghost text so any name can be typed. Run/Save still resolve an empty field to the default. Adding or switching simulation sets (and picking a topology) no longer overwrites a custom output folder name.
- **Equilibration Progress Reload:** If the job folder was deleted, Reload removes the stale card instead of showing an error alert (same outcome as a full Progress rescan).
- **Equilibration Use in form:** After loading a job, switching **Engine** or **Ensemble** updates Production to follow the sidebar again, and fills engine-specific stage fields (e.g. NAMD margin, barostat pressure/γ). Thermalization/scaffold/packing (Eq1–6) stay NVT/NPgT. No longer requires Clear form.
- **Equilibration Edit constraint:** light-mode Name / force-constant contrast; selection count uses the builder input directory (no longer always “Invalid selection”).
- **Equilibration Use in form (recovered jobs):** sticky “all NPT” protocols from older OpenMM metadata heal are corrected from on-disk inputs (packing → NPgT, finals → real ensemble). Requires updated `gatewizard` job-metadata inference.
- **Equilibration Progress:** Cluster Connect stays visible with only local jobs or an empty list (no longer requires the Remote location filter).
- **Remote job dialog:** Time-limit ± controls use tight hit targets (no nested labels) so nearby taps on touchscreens no longer change the value; time limit sits on its own row under Partition (days / hours / minutes + Slurm time on one line).
- **Equilibration (Amber resources):** GUI defaults match the API — MD stages use GPU (`pmemd.cuda`, CPU×1); only the first packing barostat stage stays CPU×6. Sidebar compute target is no longer forced to CPU-only.
- **Equilibration Stages/Details on running jobs:** merging live log stages with the protocol outline no longer falls back by index (Minimization + OpenMM Eq1… misaligned and duplicated stage names, which broke the Stages/Details panel). Match by stage name only.
- **Analysis structural grid:** titles, y-labels, and last x-ticks no longer clip; each panel clips itself so inner series are not cut at t=0. When labels/tick numbers are only on the first column or last row, inner cells keep the same plot-box size. Last/first x values sit on their ticks; extra left margin 0 does not leave a gutter. PNG/SVG exports the whole mosaic; publication legends stay print-sized.
- **Analysis membrane thickness:** starting PDB files listed as trajectories no longer crash with `NoneType` / `Box is None`.

### Changed

- **Analysis Plot Settings:** regrouped into card accordion sections (Limits & ticks with tick step next to ticks, Appearance, Series & lines, In-chart legend, Typography, Margins & spines, Advanced last); chevron disclosure; long color help is hover-only. In-chart legend controls show only when legend position is Inside (outside/none point to Grid / Overlay options).
- **Area per lipid default:** Analysis APL method defaults to **FATSLiM (external CLI)**. EVAPL is labeled experimental / not yet validated. Method picker shows algorithm names only; **LiPyphilic AreaPerLipid** (official `AreaPerLipid`) warns for pure lipids. **Run all / selected** uses the sidebar APL method (and exclude / GridMAT / VTMC params) for every set — hint + **Apply to all sets** + per-set method badges. LiPyphilic / GridMAT / VTMC expose **Exclude cutoff (Å)** and **Cutoff dim**; EVAPL uses leaflet headgroup Z-range instead. Install companion env + set `GATEWIZARD_FATSLIM` (see gatewizard `scripts/install_fatslim_env.sh` / docs).
- **Equilibration (OpenMM):** mini is folded into Eq1 (**GPU**, NVT fixed box); **all** stages including first packing (Eq3) stay **CPU×1 + GPU**. Collapsed protocol chips match expanded cards. Eq `p_freq=15` → production `100`; cutoff stays 9 Å + LRC. Amber alone still forces first packing to CPU×1.
- **Equilibration (Amber):** minimization and first packing barostat default to **CPU×1** (was ×6); later stages stay on GPU.
- **Analysis axis font:** Plot Settings → **Bold** under Axis font applies to tick numbers and X/Y axis titles (on-screen and Pub PNG/PDF).
- **Analysis panel letters:** outside A/B/C badges no longer clip in the view or on-screen PNG/SVG (wider mosaic gutter, softer hang, export frame includes letter bounds). Letters use the plot **font family**. **Letter color** control (Auto = plot text/tick color). **Apply to** every cell / first of each row / first of each column; Outside panel placement beside the square.
- **Analysis grid / overlay options:** live in a right resizable panel so plots stay visible while editing; toolbar toggles it (closed by default). Compact Layout / Axis labels / Outside legend / Background; outside strip Width / Height / Round and frame Border color / width / Box round. Removed **Cell border** (on-screen only). Overlay draw order lives in Overlay options. Pub PNG uses wider cell gaps from Gap, wider outside-legend column, GUI font family, and skips duplicating empty cell names as bold titles.
- **Analysis grid manual legend:** outside strip and Manual entries editor use light/dark theme borders and backgrounds instead of always-dark chrome. Box width/height seed from the current legend when leaving auto (no hard font/box size caps).
- **Visualize split molecules + rename:** molecule splits use absolute `index …` selections (not `resname UNK and index …`), and after rename/renumber those views are rebuilt from their atom indices so the renamed fragment stays visible without wiping other representations.
- **Analysis RMSF residue mapping:** remapping no longer re-applies to Charmm / already-original axes. CSV stores topology residue ids; original PDB numbers apply only when drawing. Over-remapped full-length series are rebuilt from the mapping file. Grid ticks use each panel’s own X range (not the active set’s labels); X/Y min–max update every mosaic panel; changing Ticks clears stale X/Y tick step so RMSF does not inherit mosaic time steps.
- **Analysis plot tools:** grid panels for non-time axes (e.g. RMSF) follow the Tools toolbar like Overlay; wheel only zooms when a tool is active.
- **Analysis error banner:** capped height with scroll, Copy + dismiss (✕), and shortened Amber `.rst7` / MDAnalysis format dumps so batch failures no longer cover the whole chart pane.
- **Analysis trajectories:** Amber `.rst7` / `.inpcrd` listed as trajectories are skipped with a clear sidebar hint (they are restarts, not DCD/XTC); backend/package reject lone restarts instead of dumping MDAnalysis `RST7` format errors.
- **Analysis / Tools trajectories:** file rows live-reorder while dragging (same midpoint behavior as simulation sets, but a sky dashed highlight instead of the amber set ring). Rows in sets and trajectory lists slide into place with a short FLIP animation so the reshuffle is easy to follow. Topology path fields show the full path on hover via a wrapper `title`.
- **Analysis defaults:** RMSD selection / APL exclude use `protein or resname …` including common D-aa and peptide caps.
- **Analysis EVAPL:** replaced the old COM half-plane clip. Exclude atoms in the **leaflet headgroup Z-range** shrink each owning Voronoi cell with **successive per-atom** clips.
- **Analysis Simulation sets:** **Add set** / **Duplicate** sit under the set list; the list can be collapsed, scrolled, and live drag-reordered (⠿ moves chips as you drag).
- **Analysis backend:** structural (RMSD/RMSF/distance/Rg) and bilayer calls now use `gatewizard.utils.trajectory_analysis` and `lipid_bilayer_analysis` instead of the historically named `namd_analysis` module. NAMD energetic analysis and equilibration progress still use `namd_analysis`.
- **Equilibration protocol:** the stage card strip can collapse via the section heading (▸/▾). Collapsed view keeps a compact summary chip per stage (name, duration, ensemble, resources, restraint count); click a chip to expand and scroll to that card. Ensemble / Load / Save stay visible while collapsed.
- **Equilibration Progress:** the cluster **Connect** control stays visible when no profiles exist; it is disabled with a hover hint to add a profile in **Settings → Clusters**. New or edited profiles are picked up when you open Equilibration or save in **Settings → Clusters** — no app restart.
- **Analysis plot layout:** Overlay vs grid is a toolbar (icons + add/remove column/row) for both Structural and Energetic. Mosaic extras live under **Grid options**; **Advanced** holds margins, tick chrome, and fonts. Min/max fields are wider than ticks/decimals; reference lines stay in the sidebar (value/width, then style/label). **Reset view** clears zoom/pan only; a menu also resets axis limits. Trajectory/log list and Time (ns) are inputs for the next Run (the plot comes from the last analysis CSV). Dash gaps scale with line width. Energetic no longer has a sidebar Compare select or Focused panel / Separate panels layout.
- **Equilibration Pull progress:** local-size poll no longer skips updates when integer % is unchanged (large files were freezing the ring/status for long stretches). Status line prefers live on-disk bytes over stale stream text; pull start reports existing local size instead of `0 / remote`.
- **Tools Fix PBC (GROMACS):** no longer shows yellow “no .tpr / provide index” warnings as soon as a PDB topology is chosen. Detect uses the GROMACS TPR / Index browse fields, and also looks for `step*.tpr` / `index.ndx` next to the topology (not only next to trajectories).
- **Sidebar output folder:** Preparation, Builder, and Equilibration use the shared `OutputPathFields` control (folder name + browse parent path), matching Tools and Analysis.
- **Sidebar output folder placement:** Preparation, Builder, and Equilibration place the output folder next to the primary actions (Prepare / Generate / Run), matching Tools and Analysis, instead of under Input at the top.
- **Equilibration default protocol:** Eq6 packing extended from 17.625 ns to **47.625 ns** so Eq1–6 total **50 ns** of MD (was 20 ns) in GUI `base.json` and matching banner copy.
- **Equilibration Eq1 label:** renamed from “heat/heating” to **thermalization** (velocities are assigned at the target temperature; there is no temperature ramp).
- **Equilibration Run on cluster:** opening the remote dialog from a progress card now seeds CPU/GPU from that job's protocol and saved resources (e.g. 1 CPU + 1 GPU) instead of the left-panel sidebar defaults (often 6 CPU).
- **Analysis Save / Load:** Saving… / Loading… spinners and in-progress notices while the session CSV/JSON is written or read; Save, Load, and Browse stay disabled until it finishes.
- **Equilibration protocol cards:** hide settings the selected engine does not wire (e.g. NAMD-only margin). Trajectory frequency is shown for all engines and labeled by engine (DCD / XTC / NetCDF). Pressure and surface tension are shown when the stage ensemble uses a barostat / membrane tension path. Stage descriptions moved to an info-hover control with clearer wording.
- **Equilibration default protocol (`base.json`):** universal membrane packing for all engines — Minimization → NVT thermalization → NVT scaffold (Eq2) → NPgT packing (Eq3–6, 50 ns MD) → production uses the sidebar ensemble.
- **Equilibration banner:** thermalize/scaffold under NVT, pack under NPgT for 50 ns of MD, then production in the selected ensemble.

### Notes

- Requires **gatewizard** API **>= 1.0.54**

## [1.0.13] - 2026-08-06

### Added

- **Analysis:** optional session name (alongside output folder name) for saved sessions — shown in the picker, load/save notices, and “Current:” identity under Saved analysis
- **Analysis:** Save when already up to date shows a short “Latest changes are already saved” notice under Saved analysis, then hides it (uses a save fingerprint so the message still appears after load/hydrate)
- **Analysis:** Clear resets left-panel settings and empties all plotted charts; mode/type/set/property view changes show a Visualize-style blur + spinner on the plot panel while charts update
- **Analysis:** energetic CSV/session stores all analyzed properties (not only checked ones); property checkboxes only show/hide plots from that full data; Run analyzes every detected property
- **Analysis:** simulation sets for structural and energetic runs — overlays, per-file stride/time, save/load sessions, chart tools (pan, zoom, range stats), and mixed structural+energetic sessions
- **Analysis:** membrane thickness / APL headgroup picking, energetic compare layouts (by property / by set / overlay), and PlotSpec-style PNG export
- **Tools:** Fix PBC job UI (engine detect, per-file stride, center selection, job cards)
- **Equilibration protocol:** explicit Minimization stage; per-stage CPU/GPU on protocol cards with bulk **Apply to MD stages**
- **Equilibration:** temporary banner that current protocols are for testing only (not production) while engine protocols are still changing
- **Equilibration Progress:** Order filter (Newest / Oldest) — cards default to newest generated job folder first
- **Equilibration (NAMD):** GPU-resident mode toggle (default on with GPU) — writes `GPUresident` on the production stage only; equilibration keeps `reassignFreq`/`reassignTemp`
- **Equilibration Progress:** job cards for local and remote runs — Watch, Pull, sync ring, expandable Stages/Details with log viewer, location/status filters, shared cluster **Connect** in the toolbar
- **Equilibration (remote / Slurm):** cluster profiles in Settings; **Run on cluster…** from job cards (connect/probe, modules, partitions, verified upload before sbatch); SSH passwords are session-only, never saved
- **Equilibration (Amber):** engine option alongside NAMD/GROMACS/OpenMM — generate/run/status, executable discovery in Settings, compute targets CPU/CUDA
- **Builder:** Amber in the 4-site water MD-engine select (FlexibleWater remains NAMD-only)
- **Analysis:** Amber energetic engine option (mdout parsing)
- **Equilibration:** **Use in form** loads the job’s protocol stages into the right-hand protocol editor (from `equilibration_job.json` / `protocol_summary.json`), not only the left-panel settings
- **Visualize — Animation:** keyframe timeline with playback, per-track fades/easing, safe-area guide, and export to video (ffmpeg) or frame sequence
- **Visualize — Animation:** Cancel button while rendering/encoding an export (stops between frames and kills FFmpeg if encoding)
- **Visualize — Viewpoints:** save/open a full view snapshot (structure, camera, representations, lights, labels, measurements)
- **Visualize — Labels:** background color/opacity, padding, corner radius, and lift distance/direction (works in live view and animation)
- **Visualize — Labels:** show/hide all labels from the Labels panel header (does not delete labels)
- **Visualize — Measurements:** same chip styling as labels (size, opacity, pad, round, lift, background) with show/hide all; type icons kept on each row; styles animate and save in viewpoints
- **Visualize — Depth of field:** camera-style focus blur in Scene rendering settings (enable, focus distance, range, blur); **Focus here** from the atom menu / toolbar; saved in viewpoints and animation keyframes (enable/disable fades via blur strength between keyframes)
- **Runtime:** conda-forge **FFmpeg** is installed with the embedded micromamba environment (Linux / macOS / WSL) so animation video/GIF export works without a separate system FFmpeg
- **Visualize:** split a representation by chain, residue, residue name, molecule, or element (not only chain)
- **Settings:** About section with authors and contributors, MIT license, and project links

### Changed

- **README:** refreshed Visualize main window screenshot (`resources/readme/main_viewer.png`)

### Fixed

- **Analysis:** structural selections are stored per analysis type (RMSD vs area-per-lipid / membrane thickness), so protein/backbone and lipid headgroup choices no longer overwrite each other; bilayer runs auto-detect headgroups when the selection is empty or still protein-like; warn when a non-lipid selection is used for bilayer analyses
- **Analysis:** “Saved session…” notice clears after further edits; also shows a job toast when the window is unfocused or another tab is open (same pattern as analysis-finished)
- **Analysis:** multi-set progress and live chart updates; energetic compare follows set visibility (no ghost plot / wrong colors); slim sessions hydrate after load
- **Analysis:** axis unit dropdowns convert plotted values immediately (structural X/Y and energetic time/energy/pressure/temperature/volume), including multi-set compare; stats follow display units
- **Analysis:** “Saved session…” notice appears under Saved analysis (not at the bottom of the left panel)
- **Analysis:** loading a session while on Energetic shows plots immediately (no Structural↔Energetic toggle); unchecking all properties hides every plot
- **Analysis:** energetic stats table follows visible sets/properties (unique Set · Property rows; hides when unchecked)
- **Equilibration:** protocol stage strip shows a horizontal scrollbar at top and bottom (kept in sync), plus left/right nav buttons when stages overflow; mouse wheel still scrolls the page
- **Equilibration (OpenMM):** default protocol resources are CPU×1 + GPU×1 for minimization, equilibration, and production
- **Status bar History:** filter is Info / All only — Detail matched All because the unused `verbose` level was never logged; secondary `detail` events still show under All
- **Visualize:** View settings and Scene rendering settings dialogs follow app light/dark theme (body-mounted dialogs now sync the `.dark` class)
- **Visualize:** chain delete no longer blacks out the canvas; **Clear scene** vs status-bar **Clear chips**; bond-loading spinner sits next to the visibility toggle
- **Equilibration (Amber):** NPgT ensemble generation no longer fails with `Unknown scheme_type 'NPGT'` — scheme labels keep lowercase **g** (`NPgT`, form value `npgt`)
- **Equilibration Progress:** loading spinner while scanning jobs; runtime prefetch; compact toolbar (Auto, Location/Status filters); pending-in-queue UX; sync-ring alignment and remote generation date; warn when watching without Connect; selected buttons readable in light mode
- **Cluster — Watch vs Pull:** Watch polls Slurm and syncs stage logs only; **Pull** downloads files with live progress bar (**Pull (partial)** while the job is still running); sync ring compares Local/Remote folder sizes
- **Cluster — remote cards & dialog:** Slurm status, node, GPU type, allocated CPUs; path recovery and scratch log sync; resubmit after cancel continues from the last completed stage (NAMD/GROMACS/OpenMM/Amber); optional `#SBATCH --nodelist`; Amber `pmemd.cuda` when GPUs > 0; dialog reuses Progress **Connect** session and seeds resources from the form
- **OpenMM Progress cards:** log rows near 100% count as stage complete; Slurm COMPLETED only when all stages finished locally
- **Equilibration:** job cards no longer show “interrupted” while MD is actively running (show “running” instead; “interrupted” only when the process has stopped and a continue is available)
- **Equilibration:** after Kill MD, do not mark the current GROMACS stage as finished/100% when the log still contains `Finished mdrun` but steps are below `nsteps` (keep partial ns; needs matching gatewizard log-parser fix)
- **Equilibration:** compute-target warning refers to the selected executable (and suggests a matching CUDA/OpenCL build from the list) instead of implying the PC has no GPU
- **Equilibration:** GROMACS `run_equilibration.sh` now includes UI CPU/GPU settings on `mdrun` (`-ntomp`, `-nb gpu`, `-pme gpu`, `-gpu_id`); OpenMM scripts pass `--device` / `--threads` (NAMD already had `+p` / `+devices`)
- **Visualize:** moving atoms with the circular-menu gizmo no longer snaps back on dismiss; selection markers and the main representation stay on the same in-memory coordinates (late `/get-structure` responses cannot undo a transform)
- **Visualize — Animation:** select-tool hover / temporary highlight layers are cleared and excluded when capturing a keyframe (no residual yellow/ball-stick selection baked into the animation)
- **Visualize:** glowing material point lights no longer flicker while moving the pointer in select mode
- **Visualize — Animation:** GIF export works with FFmpeg (palette filter uses `-filter_complex`; frame sequence starts at `frame_000001.png`)
- **Visualize:** select / right-click only hit drawn atoms — hidden views (e.g. water) are ignored; cartoon/tube pick backbone only so VDW and ball-and-stick layers are easier to target

### Changed

- **Equilibration (remote):** generate locally first (**Run locally** on the left panel); cluster submit on the job card via **Run on cluster…**; Slurm runs `run_equilibration_cluster.sh`, local runs use `run_equilibration.sh`
- **Visualize:** transforms (gizmo / dialog) update coordinates in memory — no temp PDB on every drag; **Save PDB** writes when you choose (marker when unsaved)
- **Visualize:** Measurements and Labels sections start collapsed so representations stay easier to reach
- **Visualize — Animation:** keyframes can store sparse coordinate patches for moved atoms so playback/export can interpolate atom motion without duplicating full structures
- **Visualize — Animation:** unsaved atom moves (like unsaved color/representation edits) revert to the last keyframe when scrubbing the timeline; capture a keyframe to keep the new positions

### Notes

- Requires **gatewizard** API **>= 1.0.53**

## [1.0.12] - 2026-07-22

### Added

- **Equilibration:** discover runs under the working directory (engine, variant, ensemble); watch multiple jobs with compact stage bars; **Run** and **Continue** on job cards (stage-level resume via `POST /continue-equilibration`); per-job simulated ns total and CPU/GPU resource summary; **Use in form** restores output folder, engine, input directory, ensemble, and protocol; per-card **Reload** (`POST /equilibration-job-summary`) after manual JSON edits; per-output-folder generate/run locking while MD runs elsewhere
- **UI:** bundled Roboto (SIL OFL) for renderer and splash so type matches across Windows / macOS / Linux; charts, axes gizmo, and transform gizmo use the same face
- **UI:** shared `gw-notice` / `gw-chip` styles (neutral surface + brand accent bar) and brand yellow/green palette tokens
- **Splash:** step-weighted install progress (percent + bar + hex), square window, activity dots / shimmer, and elapsed timer

### Changed

- **UI:** status banners, validation messages, job cards, footer chips, and job toasts use the shared notice/chip styles instead of ad-hoc colored boxes
- **Preparation / Builder / Equilibration / Analysis:** main content panes use the theme background color for consistent light/dark chrome
- **Splash:** status shows `Step i/n · XX%`; real % on the lower bar; hex loops independently; install updates coalesced so the UI stays in sync under load
- **Runtime install:** split bootstrap (base → AmberTools → OpenMM); skip unused `cudatoolkit`; default CPU GROMACS (CUDA via `GATEWIZARD_CONDA_GROMACS_CUDA=1`); single-flight lock; quieter console progress; elapsed time in `runtime-install.log`
- **Equilibration / Settings:** MD engine **Variant** (`CPU` / `CUDA` / …); unified **Compute target** (Auto / CPU / CUDA, plus OpenCL / Metal for OpenMM) with local-vs-script chips (fixes OpenMM CPU selection snapping back to Auto)
- Requires gatewizard API **1.0.51** (job metadata, GROMACS minimization progress, OpenMM resume labels)

### Fixed

- **Equilibration:** OpenMM per-stage simulated ns no longer accumulates across stages (gatewizard `parse_openmm_log` fix)
- **Equilibration:** Continue dialog and resume labels show the correct stage name after kill mid-run (e.g. **Equilibration 2**, not stage 1)
- **Equilibration:** GROMACS minimization stages show steps and wall time (not ns/day); hover tooltip when minimization converged early before all requested steps
- **Linux / WSL:** splash/main open on the console’s Windows monitor — WSLg is one wide X11 screen, so placement maps Windows monitor work areas into that virtual space
- **Settings → Versions:** “Download GUI” prefers the Linux `.deb` (not AppImage); under WSL opens the Windows host browser (`cmd.exe start` / `wslview`) when `xdg-open` fails; shows the download URL and an error if the browser cannot open
- **Build:** theme antiflash script uses `type="module"` so Vite bundles it into the packaged renderer

## [1.0.11] - 2026-07-15

### Fixed

- **Builder:** ligand parametrization writes `ligand_params/` under the Builder output folder (working directory + left-panel folder name), not next to the input PDB.
- **Builder:** Initial / Final ligand 2D controls are toggles to display initial PDB vs parametrized mol2.
- **File dialogs (Linux):** open dialogs start in the set working directory; if none is set, use the directory where GateWizard was launched (avoids GTK “Recent” as the default view)
- **Settings → Versions:** Regroup dependencies in External Python Packages, External tools, and MD Engines lists. All available engines are discovered as in Equilibration page.
- **Settings:** fixed dialog height so switching tabs (Notifications → Versions, etc.) does not resize/recenter and shift the left nav under the cursor
- **Visualize:** MemPro / Packmol panels keep a visible warning when no working directory is set; Fill with water / Run MemPro ask to confirm before proceeding without one
- **Preparation:** terminal-caps warning only for the selected working file (not the post-PropKa `*_capped.pdb`); Run PropKa disabled when pH/Cap unchanged; always refreshes from the initial PDB; Old ID / New ID columns; pdb4amber “Gaps” note clarified
- **Visualize:** covalent bonds are precalculated on structure load (`needs_bonds`), so ball-and-stick is ready without a second wait
- **Preparation:** split protonation table + embedded 3D viewer (tube protein, CPK ball-and-stick on row / Ctrl+click multi-select); approximate ghost H preview when State changes (`/preview-protonation`)
- **Visualize / Preparation:** fixed `/get-structure` crash when guessing bonds on a newly cached file (`bond_guessed` on None cache entry)
- **Builder:** MD engine selector only shown for 4-site waters (OPC / TIP4P-D / TIP4P-Ew), with a short note that NAMD needs FlexibleWater; hidden for other water models (generic Amber path)
- **Visualize:** large-system load — auto-use companion `.prmtop`/`.psf` when beside the PDB (skip full `guess_bonds`); solute+water bond fallback; columnar atom payload + gzip; centered 3D spinner with elapsed time; optional “Open with topology…”
- **Visualize:** ball-and-stick reuses bonds already loaded with the structure (filter by selection) instead of re-calling `/get-structure` when switching protein/ligand views
- **Linux (GNOME):** maximized frameless window no longer leaves an extra gap under the top panel (Windows taskbar reserve was incorrectly applied on Linux)
- **Linux / WSL:** when maximized under WSLg, keep the Windows 11 taskbar visible (taskbar reserve still applies on WSL; native Pop/Ubuntu trust workArea only)
- **Linux / WSL:** packaged `.deb` maximize no longer covers the Windows taskbar (differs from `npm run` `dev` — desktop launches often lack `WSL_*` env; force host-taskbar margin + broader WSL detection)
- **Linux:** suppress Chromium `vaInitialize failed` startup noise (disable unused VA-API video decode/encode; does not affect 3D WebGL)
- **Linux (GNOME/Wayland):** dock shows GateWizard icon instead of a generic gear — set `desktopName` + `syncDesktopName`, bump electron-builder to 26.15.3 so `.desktop` id matches Electron app_id

### Changed

- Requires gatewizard API **1.0.48**

## [1.0.10] - 2026-07-14

### Fixed

- **Release:** package installers use PyPI `gatewizard[full]>=1.0.47` (local editable `-e` was a silly mistake.)

### Changed

- Requires gatewizard API **1.0.47** (same as 1.0.9)

## [1.0.9] - 2026-07-13

### Added

- **Analysis:** structural plots show the atom/residue selection under the title; toggle in Plot Settings (“Show selection on plot”)
- **Runtime:** conda-forge GROMACS in the embedded env (Linux: try CUDA then CPU; macOS: CPU). System `gmx` / GMXRC installs remain usable alongside.
- **Equilibration:** engine version picker — scan PATH / conda / common prefixes (incl. GMXRC); optional Custom path

### Fixed

- **Equilibration:** false “Job failed” notification when GROMACS prints unused-macro warnings that contain the phrase “spelling error” (status poll no longer treats bare `error` as failure)

### Changed

- Requires gatewizard API **1.0.47**

## [1.0.8] - 2026-07-11

### Added

- **Settings hub** (gear icon): notifications, appearance (theme), scene startup defaults, versions & updates
- **Desktop notifications** when preparation, equilibration, analysis, MemPro, Packmol, or PropKa finish (window unfocused/minimized, or a different sidebar tab; toggle in Settings). Green in-app banner above the status bar; system toasts when the window is away (not reliable on WSL).
- **Startup update check** with badge on Settings and a dismissible “Updates available” dialog
- **App-wide error dialog:** scrollable, bounded height, Copy + OK (replaces oversized native `alert` on Mac)
- **Preparation:** warn when Cap termini is on and the PDB already has ACE/NME (or `*_capped` name); skip re-capping via backend
- **Equilibration (GROMACS):** water, ions, other, and custom MDAnalysis constraint selections (requires gatewizard with GROMACS posres support)
- **Workflow output folders** with numbered defaults per tab (`01_preparation_*`, …, `04_analysis_*`)
- **Visualize — Packmol hydration** (Tools menu, interactive box, volume estimate, fill cavity, custom input)
- Packmol hydration output history (load prior jobs from the working directory)
- Shared sidebar styling across workflow tabs
- Linux multi-size icon generation for packaging
- **Preparation:** “Remove protein hydrogens” before pdb4amber (on by default; ligands/hetero kept)
- **Builder:** Advanced “Remove protein hydrogens”; warning when protein H detected with link to Advanced
- **Visualize:** Points representation (lightweight default for new reps); right-click Duplicate / Remove on representations
- **Visualize:** Split representation by chainID (context menu + View settings)
- **Visualize:** Subtle atom count when a structure is loaded
- **Equilibration:** Loading indicator while system is loaded after selecting an input folder
- **Clear** action on Preparation, Builder, Equilibration, and Analysis (replaces Preparation Reset)

### Changed

- Scene rendering settings no longer auto-persist from the Visualize panel; optional **Remember scene defaults** in Settings
- Dependency versions UI moved into Settings (replaces the grimoire icon)
- Sidebar theme toggle is session-only; startup theme is set in Settings → Appearance
- **Builder:** Sticky job log follow (pauses when scrolled up); number steppers for water/boundary distance
- **Preparation:** Number steppers for target pH and max S–S distance
- **Builder:** Cleaner sidebar; explicit box mode hides water/boundary fields
- **Builder:** `--notprotonate` restored in Advanced settings (on by default) to keep PropKa states
- **Visualize:** “Add view” renamed to “Add representation”; new reps default to Points instead of vdW
- **Visualize:** Selection placeholder uses valid MDAnalysis syntax (`chainID A · resid 1:20`)
- **Visualize:** Double-click a representation label to edit its selection inline
- **Visualize:** Color scheme label “Goodsell” renamed to “Pastel” (color only; material stays Goodsell)
- **README:** Fedora AppImage install notes
- Requires gatewizard API **1.0.46**

### Fixed

- **Preparation:** PropKa with Cap on an already-capped PDB no longer fails with Topology `elements` errors
- **Visualize:** 3D viewer stays aligned on panel resize; MemPro/Packmol panels close correctly after reload
- **Visualize:** Ghost water preview matches calculated free volume, not the full box
- **Equilibration:** NPgT ensemble sent correctly (`NPgT`, not `NPGT`)
- **Equilibration:** Sidebar scroll layout
- **Preparation:** Prepare no longer looks for `*_capped_capped.pdb` after PropKa capping

## [1.0.7] - 2026-07-03

### Added

- **Builder:** Add packmol-memgen `--dist` as “Boundary distance” with default `12 Å`

### Fixed

- **Linux / WSL runtime startup:** Persist dependency cache state after requirements updates so MemPrO and OpenMM checks do not repeat on every launch

### Changed

- **Builder:** Default water layer thickness (`--dist_wat`) is now `26 Å`
- Requires gatewizard API **1.0.44**

## [1.0.6] - 2026-07-01

### Added

- **Light / dark theme:** Sun/moon toggle in the activity sidebar; preference persists across restarts; title bar and taskbar icons follow the theme
- **Visualize — 3D scene settings:** Viewport background follows app theme by default; sun button on the Representations toolbar opens a panel for background color, lighting, Goodsell outlines, and reset (saved in `gw_viewer_settings`)
- **Visualize — Goodsell material:** David Goodsell–style preset (cartoon, tube, ball-and-stick, vdW) with per-view outline and flat-lighting options
- **Visualize — Glowing material:** Emissive preset for highlighting regions in the 3D view
- **GitHub:** Issue templates and community docs for bug reports and feature requests

### Fixed

- **Visualize — secondary structure (CHARMM/NAMD):** Align atom/residue chain IDs in `/get-structure` with gatewizard SS assignment (`resolve_pdb_chain_id` for long segids like `PROT`), so cartoon/tube coloring works when PSIQUE fails or falls back
- **Visualize — Glowing material:** Fix freezes and WebGL bulb shader overflow on some GPUs
- **Dev — CSP:** Allow Vite dev server and Threlte WebAssembly in the renderer content security policy
- **macOS runtime — broken SSL / pip:** Detect corrupted OpenSSL, repair or wipe `mamba-env` and reinstall; migration no longer rewrites binary `.dylib` files as text

### Changed

- **Splash:** Placeholder circle logo with “GateWizard” label inside the hex; key-flip animation removed; spark progress border kept while the brand is being redesigned
- **Branding:** Temporary circle logos for title bar, taskbar, installer, and README header
- **Releases:** Linux (AppImage + `.deb`) and macOS (`.dmg`) only — **no native Windows `.exe`**; Windows users install via **WSL**
- **README:** Windows/WSL install guidance; native Windows marked unsupported
- Requires gatewizard API **1.0.43** (library-only package; no `gatewizard` console command)

## [1.0.5] - 2026-06-19

### Fixed

- **Visualize — MemPro Apply:** Applies the MemPro rigid-body orientation to the loaded structure, keeping ligands, water, and other molecules instead of replacing the view with MemPro output only
- **Equilibration — Generate Input Files (NAMD):** Input generation no longer requires NAMD to be installed on PATH; the executable name is written into the run script and only needed when you run equilibration. GROMACS still requires `gmx` during setup (index/posres generation).
- **Visualize — secondary structure:** Cartoon/tube/SS coloring uses the API assignment chain (PSIQUE first, then PDB records, then CA-angle heuristic) instead of calling PSIQUE only in the backend, so SS still renders when PSIQUE is unavailable (e.g. Windows)
- **Builder — input-files warning:** The yellow “Input files have not been generated yet” banner no longer reappears after Start Preparation once inputs have been generated
- Windows `.exe`, installer, and shortcuts use the GateWizard logo (`afterPack` applies the icon via `resedit`, avoiding winCodeSign symlink issues on Windows).
- NAMD and GROMACS are detected when opening the app from the desktop or Start menu, not only from a terminal.
- **macOS — PDB download (Visualize):** Downloading a structure by PDB ID failed with HTTP 500 because the backend tried to save files in a read-only working directory in packaged apps; downloads now use a writable app data directory (`GATEWIZARD_USER_DATA`).
- **macOS — Prepare (Preparation):** Clicking Prepare failed with HTTP 500 when writing the protonated PDB or running `pdb4amber`; output paths are validated, errors are reported clearly, `CONDA_PREFIX` is passed to the backend, and protonated files are saved to the working directory when one is set.
- **macOS — conda runtime path:** Move micromamba env from `Application Support` (spaces in path break `pdb4amber` shebangs) to `~/Library/gatewizard-gui`; existing installs are migrated on next launch and stale interpreter paths in the env are rewritten.

### Changed

- Requires gatewizard API **1.0.40** (MemPro full-structure apply, SS fallback, macOS tleap/PropKa/pdb4amber fixes).

## [1.0.4] - 2026-06-08

### Added

- Cross-platform release workflow (Linux AppImage/deb, Windows installer, macOS dmg).
- In-app update check and dependency versions UI.

### Changed

- Platform-specific executable names (`gatewizard-gui-linux`, `gatewizard-gui-win`, `gatewizard-gui-mac`).
