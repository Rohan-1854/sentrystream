# Labelling guide

150 frames in `data/labelling/images`, already pre-labelled by the model in `data/labelling-import`.
The job is to correct them, not to start from nothing.

## Open the frames

1. Go to https://www.makesense.ai and click **Get Started**. It runs inside the browser; the pictures are not uploaded.
2. Drop in every picture from `data/labelling/images`, then choose **Object Detection**.
3. Load the class names from the file `data/labelling/labels.txt`.
4. Choose **Actions > Import Annotations > Multiple files in YOLO format**. Open `data/labelling-import`, press Ctrl+A to select all 151 files (150 frames and `labels.txt`), and confirm.

## Correct each frame

- **Missing object:** draw a box. The `crossing` frames need this most: some vehicles at the picture edge and most people are still missing.
- **Wrong box:** delete it, for example a planter marked as a van.
- **Wrong class:** change it. A pickup or goods vehicle is `truck`, a minibus or box-shaped car is `van`.
- **People:** `pedestrian` is standing or walking. `people` is any other pose, such as sitting or riding.
- Boxes touch the edges of the object. If part is hidden, box only what you can see.
- Skip anything you cannot recognise when zoomed in.

## Save

Export every 30 minutes or so, because closing the tab loses the work:
**Actions > Export Annotations > YOLO format (.zip)**, saved in `data/labelling/`.

Start with the `crossing` frames, then `busy-intersection`, then `intersection`.
