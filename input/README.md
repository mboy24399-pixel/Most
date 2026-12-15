# Optional inputs

Drop your own footage here and it replaces the generated background for that video:

    input/broll/<slug>.mp4            one clip (.mp4 .mov .mkv .webm .m4v) for the video whose slug is <slug>
    input/broll/<slug>/               or a folder of clips (the first one, sorted by name, is used)

Clips are scaled/cropped to 1080x1920, looped to the video's length, darkened and slightly blurred so
the cards and captions stay readable. Use only footage you own or have the rights to use.
Everything in this folder except this README is git-ignored.
