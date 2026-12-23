# Kestrel

A drone and model-aircraft simulator that runs in the browser. Plug in your RC transmitter, pick an aircraft, and fly races, freestyle, camera work, landings, patrols and deliveries over five original maps.

**[▶ Play](https://yusuuferkan.github.io/drone-simulator/)** (needs a desktop browser with WebGPU or WebGL 2)

![Lantern Quay at night](docs/harbor.jpg)

| | |
| --- | --- |
| ![Pinewater](docs/pinewater.jpg) | ![Ochre Rift](docs/ochre.jpg) |
| ![Foundry 9](docs/foundry.jpg) | ![Meridian Heights](docs/skyline.jpg) |

## What is in it

- **Rigid-body flight at 1000 steps per second.** Battery, motors, propellers and airframe are modelled separately, so voltage sag, spool-up lag, prop wash and stalls come out of the maths.
- **Real transmitters.** EdgeTX and OpenTX radios in USB joystick mode, with a guided setup, end points, reverse, deadband, expo and switch mapping. Gamepads and the keyboard work too.
- **Four aircraft**
  - **Swift 5**: 5 inch 6S FPV quad. Acro, horizon and angle modes.
  - **Heron 9**: camera drone with position hold, altitude hold, three speed profiles and a gimbal.
  - **Albatross**: 1.3 m aeroplane with ailerons, tail, rudder and wheels.
  - **Tern**: 1 m flying wing with elevons.
- **Five maps**
  - **Pinewater**: mountain lake, forest trail and an old timber viaduct.
  - **Ochre Rift**: desert gorge with arches and a narrow side slot.
  - **Foundry 9**: abandoned steelworks you can fly through.
  - **Meridian Heights**: city rooftops, streets and an elevated tram line.
  - **Lantern Quay**: container port and neon quarter at night.
- **Missions.** Gate races with ghosts and split times, freestyle with trick scoring, filming a moving subject, landing circuits, survey patrols, and parcels on a swinging line.
- **Workshop.** Change mass, thrust, motor KV, drag and battery size, plus rates and PID gains.
- **Replay** with chase and ground cameras, and a digital or analogue FPV picture.

## Connect a transmitter

1. Switch the radio on and connect it with a USB **data** cable.
2. When the radio asks, choose **USB Joystick (HID)**.
3. Open the game and move both sticks. Browsers hide a controller until it moves.
4. Go to **Controller → Set up and calibrate** and follow the seven steps: centre the sticks, move them to every corner, push throttle, yaw, pitch and roll once each, then flip your arm switch.

The setup is stored per radio in your browser. On the same page you can reverse a channel, change deadband and expo, type end points, and assign switches for arming, flight mode, restart, camera and speed profile.

If the radio does not appear, check that the cable carries data, that the radio is not in storage or serial mode, and that the page has focus. For the lowest latency, close other programs that read the joystick.

## Keyboard

| Key | Action |
| --- | --- |
| `W` `S` | throttle (climb and descend in GPS hold) |
| `A` `D` | yaw |
| Arrow keys | pitch and roll |
| `Shift` | hold for full stick travel |
| `Q` `E` | tilt the gimbal |
| `Space` | arm and disarm |
| `M` | flight mode |
| `C` | camera |
| `Z` `X` | zoom out and in |
| `H` | hide or show the flight data |
| `F` | speed profile |
| `R` | restart |
| `Esc` | pause |

New to FPV? Start with the Swift in angle mode, or with the Heron. Acro on a keyboard is hard; use a radio or a gamepad.

## How the flight model works

All physics runs at a fixed 1 kHz, independent of the frame rate. The code is in [`src/physics`](src/physics).

**Body.** One rigid body with a diagonal inertia tensor. Translation uses velocity Verlet, rotation an explicit midpoint step that includes the gyroscopic term.

**Powertrain.** A LiPo cell curve and internal resistance feed a DC-equivalent motor circuit, which spins the inertia of bell and propeller. Back-EMF, winding loss and propeller torque set the rotor speed. Thrust falls with climb speed through the advance ratio.

**Quads.** Each rotor produces thrust, in-plane drag and reaction torque at its own position and local airflow. On top of that:

- ground effect per rotor (Cheeseman–Bennett form)
- prop wash when sinking into the aircraft's own wake
- gyroscopic torque from the net rotor momentum
- quadratic body drag per axis

**Flight controller.** Every quad mode ends in the same loop: rate setpoint, PID with feed-forward, then an X mixer with airmode that shifts the mix to keep attitude authority at zero and full throttle. The Heron adds velocity and position loops above it.

**Fixed wing.** Wing, tail and fins are split into panels. Each panel sees its own airflow from forward speed, body rates, downwash and propeller slipstream, and has lift and drag curves over the full ±180°. Roll damping, adverse yaw, tip stall and spins follow from that and are not scripted.

**Contact.** Aircraft are sets of spheres tested against a terrain height field and boxes, cylinders and spheres. Impulses include friction and restitution, and landing gear rolls forward but resists sliding sideways.

**Limits.** The aerodynamic coefficients are estimates for typical airframes of each size. They are not identified from flight logs of a specific aircraft. Rotor wakes do not interact with each other or with walls.

## Graphics

Three.js with its WebGPU renderer, falling back to WebGL 2. Materials, sky, water and post-processing are written as node shaders. All textures and models are generated at start-up, so there are no asset downloads. Quality has four levels, and the resolution can adapt to hold the frame rate.

URL options for testing: `?gl` forces WebGL 2, and `?q=low|medium|high|ultra` sets the quality.

## Run it locally

Needs Node 20.19 or newer.

```bash
npm install
npm run dev
```

```bash
npm test
npm run build
```

`npm test` covers rigid-body conservation laws, motor and battery behaviour, hover, rate response, prop wash, glide ratios, stall speed, collisions, stick calibration and mission scoring. The build in `dist/` is static and works from any path.

## Licence

Code and generated content are under the [MIT licence](LICENSE). [ASSETS.md](ASSETS.md) lists sources: the project uses no downloaded art or audio. All places, signs and names are invented.
