# img2catalog (fixture)

img2catalog reads the imaging studies in an XNAT instance and publishes a description of them to a
FAIR Data Point, so the studies can be found without opening XNAT.

## Usage

Point it at an XNAT address and a FAIR Data Point address, then run `img2catalog sync`. It
describes each project as a dataset, with its title, size and licence, when XNAT has them.

## Limits

Only projects the account can read are described. Nothing about individual people is published.
