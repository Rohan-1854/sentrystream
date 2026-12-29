import { z } from 'zod';

const fraction = z.number().finite();

export const DetectionMessage = z.object({
  stream: z.string().min(1).max(64),
  run: z.string().min(1).max(64),
  frame: z.number().int().nonnegative(),
  videoTime: z.number().nonnegative(),
  sentAt: z.number(),
  tracks: z.array(
    z.object({
      id: z.number().int().positive(),
      class: z.string(),
      confidence: z.number(),
      box: z.tuple([fraction, fraction, fraction, fraction]),
      lat: z.number(),
      lon: z.number(),
    }),
  ),
});
export type DetectionMessage = z.infer<typeof DetectionMessage>;

export type Point = [number, number];
export interface Zone { id: number; name: string; polygon: Point[] }
