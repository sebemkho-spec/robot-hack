# Can the robots actually knock each other over?

**Short answer: probably yes, but it will look more like sumo than boxing.** Knocking a
robot over takes very little force. A straight head-on charge is borderline, though, and the
small motors are the weak point. The numbers below rest on estimates, so measure them with
the [kitchen-scale test](#check-it-in-10-minutes-with-a-kitchen-scale).

## What the robot is made of

- **Motors.** The code's servo driver is called "HD1910", which matches the Feetech HD-1910
  bus servo. Its listed stall torque is 10 kg·cm at 6 V (about 1 N·m), but its rated load is
  only 2.2 kg·cm at 4.8 V (about 0.2 N·m). Each one weighs about 21 g and has a 1:320 gear
  ratio ([spec source](https://openelab.com/blogs/learn/microduck-servo-choice-feetech-hd-1910-c001-diy-biped)).
  The stall figure is only for short bursts.
- **Size (estimated).** The code's test settings put the body 0.24–0.31 m off the ground, so the
  robot is probably about half a metre tall and roughly 1.5–2 kg.
- **Speed.** The test settings cap walking at about 0.4 m/s, ramping up at 0.1 m/s². The real
  robot's limits aren't public.

## Three questions

### 1. How hard must you push to tip a standing robot?

A robot tips when the push times its height beats its weight times half its foot length:

```
push needed = weight × half foot length ÷ push height
            ≈ 18 N × 0.045 m ÷ 0.3 m ≈ 2.7 N   (about the weight of a can of soda)
```

Hit it from the side while it's on one foot mid-step, and it takes only **about 1.2 N**.

### 2. Can a robot push that hard?

- **Friction isn't the limit.** The feet can grip up to about 9 N before sliding, so robots will
  tip before they slide.
- **The motors can manage it in short bursts.** A 2.7 N push needs about 0.3–0.7 N·m at the
  hips. That's above the servo's steady rating but below its stall limit, so long shoves heat
  the motors.
- **Newton's third law is the catch.** The pushing robot is pushed back just as hard. Two
  identical robots standing the same way tip at the same force, so it's a stalemate. The one
  that leans in, pushes higher on the other robot, or stands wider wins.
- **All fours beats two legs.** On all fours a robot is low and wide, so it can shove about
  twice as hard before tipping. A two-legged robot can barely tip a four-legged one.

### 3. Can a charge knock a robot over?

This treats the target as a stiff block pivoting on the edge of its foot. Mass mostly cancels out.

| Target | Charge speed needed |
| --- | --- |
| Standing still, hit front-on | ~0.4–0.55 m/s |
| On one foot mid-step, hit from the side | ~0.2 m/s |

At up to 0.4 m/s, a head-on charge is borderline. A side or back hit on a robot that's stepping
or turning should work. The walking AI fights back, though: if it was trained against shoves, it
will step to catch itself, and real thresholds will be higher.

## What this means for the game

- **Best moves:**
  - hit the other robot from the side or back while it steps or turns
  - go on all fours to shove
  - push high on the opponent

  Head-on, two-legged against two-legged, is a coin flip that often ends with both falling.
- **Rounds may run long.** Consider a sumo ring-out rule, where being pushed out of a marked
  circle loses. The referee uses **Call K.O.** for it.
- **Protect the robots.** Each fall is about 5 J, often onto the head and camera, and long
  shoves overheat the servos. Use foam mats, keep rounds around 60 s, and rest the robots
  between rounds.

## Check it in 10 minutes with a kitchen scale

Grams on the scale ÷ 100 ≈ newtons.

1. **Tip test.** Slowly press the scale against the standing robot's chest. Note the reading when
   it starts to tip or step. The estimate predicts about 200–300 g.
2. **Push test.** Hold the scale against a box at chest height and let the robot walk into it.
   **If the push reading is higher than the tip reading, knockdowns will happen.**
3. **Speed test.** Time the robot walking 1 m at full speed. Head-on knockdowns need about
   0.4 m/s or more.
