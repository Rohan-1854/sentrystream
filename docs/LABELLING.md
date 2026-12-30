# Labelling guide

21 frames of Indian roads in `data/labelling-india/images`, already pre-labelled by both models
being compared. The job is to correct about 749 boxes, not to start from nothing.

## Open the frames

1. Open https://www.makesense.ai in a new tab and click **Get Started**. It runs inside the browser; the pictures are not uploaded.
2. Drop in every picture from `data/labelling-india/images`, then choose **Object Detection**.
3. When asked for labels, choose **Load labels from file** and pick `data/labelling-india/labels/labels.txt`.
4. Choose **Actions > Import Annotations > Multiple files in YOLO format**. Open `data/labelling-india/labels`, press Ctrl+A to select all 22 files, and confirm.

## Rules

| Label | Use it for |
|---|---|
| `auto` | Auto-rickshaws and other three-wheelers. **The models often call them `van` or `car`, so look for these first** |
| `motor` | A scooter or motorcycle **together with its rider, in one box**. Parked ones count too |
| `person` | People on foot only |
| `car` | Hatchbacks, sedans, SUVs, jeeps |
| `van` | Box-shaped vans such as an Omni or Eeco |
| `truck` | Lorries, tippers, pickups, Tata Ace |
| `bus` | Buses and minibuses |
| `bicycle` | A bicycle together with its rider |

- Never use `unused-1` or `unused-6`. They only keep the numbering right.
- Add missing objects, delete wrong boxes, and correct wrong labels.
- Boxes touch the edges of the object. If part is hidden, box only what you can see.
- Skip anything you cannot recognise when zoomed in.

## Save

Closing the tab loses the work, so export about every 30 minutes:
**Actions > Export Annotations > YOLO format (.zip)**, saved in `data/labelling-india/`.

Order: `kerala-road`, `lake-highway`, `punjab-road`, `bengaluru-jam`. Do `town-road` last; it is one very crowded frame.

## Score

    python inference/score_clips.py --detections data/detections data/detections-india

Unzip the export into `data/labelled-final` first. These frames are only for testing, never for training.
