import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useMutation } from "@tanstack/react-query";
import { Calendar, Camera, GraduationCap, Heart, Home, Mail, MapPin, Users, X } from "lucide-react";
import { useLocation } from "wouter";
import { dayOf } from "@shared/dates";
import { MAX_LISTING_PHOTOS, typedListingSchema } from "@shared/rules";
import { useAuth } from "@/hooks/use-auth";
import { deviceZone } from "@/lib/dates";
import { goTo } from "@/lib/focus";
import { listingPaths, refreshListings } from "@/lib/listings";
import { apiRequest } from "@/lib/queryClient";
import { shrinkPhoto } from "@/lib/shrink-photo";
import BackButton from "@/components/back-button";
import { Choice } from "@/components/choice";
import { Field, FieldError, focusFirstProblem } from "@/components/field";
import { FormSection } from "@/components/form-section";
import { SubmitBar } from "@/components/submit-bar";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const choices = {
  roomType: { private: "Private Room", shared: "Shared Room", studio: "Studio" },
  housingType: { apartment: "Apartment", house: "House", condo: "Condo", townhouse: "Townhouse", dorm: "Dorm", shared_house: "Shared House" },
  genderPreference: { any: "Any", male: "Male", female: "Female", non_binary: "Non-binary" },
  studentYear: { any: "Any", freshman: "Freshman", sophomore: "Sophomore", junior: "Junior", senior: "Senior", graduate: "Graduate" },
  studyHabits: { flexible: "Flexible", quiet: "Quiet", moderate: "Moderate", social: "Social" },
  socialPreferences: { balanced: "Balanced", introverted: "Introverted", extroverted: "Extroverted", flexible: "Flexible" },
};
const lifestyles = {
  no_smoking: "No Smoking", pet_friendly: "Pet Friendly", vegetarian: "Vegetarian/Vegan",
  clean: "Very Clean", quiet: "Quiet Environment", social: "Social Friendly",
};
const amenities = {
  WiFi: "WiFi", Laundry: "Laundry", Kitchen: "Full Kitchen", Parking: "Parking", Gym: "Gym/Fitness", Pool: "Pool",
  "Near Campus": "Near Campus", "Public Transport": "Public Transport", Furnished: "Furnished", Balcony: "Balcony/Patio",
};

const secondaryText = { color: "var(--text-secondary)" };

export default function AddListing() {
  const [, setLocation] = useLocation();
  const user = useAuth().user!;
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [triedToSave, setTriedToSave] = useState(false);
  const [photos, setPhotos] = useState<{ blob: Blob; preview: string }[]>([]);
  const [photoProblem, setPhotoProblem] = useState("");
  const [isShrinking, setIsShrinking] = useState(false);
  const [form, setForm] = useState({
    title: "", description: "", rent: "", utilities: "", location: "", city: "", state: "", zipCode: "", university: "",
    distanceToCampus: "", availableFrom: dayOf(new Date(), deviceZone()), availableTo: "", contactInfo: user.email,
    roomType: "private", housingType: "apartment", genderPreference: "any", studentYear: "any", studyHabits: "flexible",
    socialPreferences: "balanced", lifestylePreferences: [] as string[], amenities: [] as string[],
  });
  type FormField = keyof typeof form;
  const update = (changes: Partial<typeof form>) => setForm((current) => ({ ...current, ...changes }));

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Optional text left empty is not sent, and the server's own rules say what is wrong.
  const request = {
    ...Object.fromEntries(Object.entries(form).map(([field, value]) => [field, typeof value === "string" ? value.trim() || null : value])),
    title: form.title,
    location: form.location,
    city: form.city,
    availableFrom: form.availableFrom,
    contactInfo: form.contactInfo.trim(),
    rent: form.rent.trim() ? Number(form.rent) : null,
    utilities: form.utilities.trim() ? Number(form.utilities) : null,
  };
  const problems: Partial<Record<FormField, string>> = {};
  for (const issue of typedListingSchema.safeParse(request).error?.issues ?? []) {
    problems[issue.path[0] as FormField] ??= issue.message;
  }

  const createMutation = useMutation({
    mutationFn: () => {
      const body = new FormData();
      body.append("listing", JSON.stringify(request));
      photos.forEach(({ blob }) => body.append("photos", blob, "photo.jpg"));
      return apiRequest("POST", listingPaths.all, body);
    },
    onSuccess: () => void refreshListings(),
  });
  const save = () => {
    setTriedToSave(true);
    if (Object.keys(problems).length === 0 && photos.length > 0) createMutation.mutate(undefined, { onSuccess: () => setLocation("/roommates") }); // unless they have left this page by then
    else focusFirstProblem();
  };

  const addPhotos = async (files: File[]) => {
    const room = MAX_LISTING_PHOTOS - photos.length;
    const found: string[] = files.length > room ? [`A listing can have ${MAX_LISTING_PHOTOS} photos.`] : [];
    setIsShrinking(true);
    // One at a time: a phone can run out of memory opening ten large photos at once.
    for (const file of files.slice(0, room)) {
      try {
        const blob = await shrinkPhoto(file);
        setPhotos((current) => [...current, { blob, preview: URL.createObjectURL(blob) }]);
      } catch (error) {
        found.push((error as Error).message);
      }
    }
    setIsShrinking(false);
    setPhotoProblem(found.join(" "));
  };
  const removePhoto = (preview: string) => {
    URL.revokeObjectURL(preview);
    setPhotos((current) => current.filter((photo) => photo.preview !== preview));
  };
  const kept = useRef(photos);
  kept.current = photos;
  useEffect(() => () => kept.current.forEach(({ preview }) => URL.revokeObjectURL(preview)), []);

  const text = (field: FormField, label: string, more: ComponentProps<"input"> = {}) => (
    // A wrong amount shows straight away, the rest after the first try to save.
    <Field label={label} error={(triedToSave || ((field === "rent" || field === "utilities") && form[field])) && problems[field]}>
      {(props) => (
        <Input {...props} maxLength={255} value={form[field]} onChange={(event) => update({ [field]: event.target.value })} className="h-12 text-base" {...more} />
      )}
    </Field>
  );
  const choice = (field: keyof typeof choices, label: string) => (
    <Choice label={label} value={form[field]} onChange={(value) => update({ [field]: value })} options={Object.entries(choices[field])} />
  );
  const checks = (field: "lifestylePreferences" | "amenities", title: string, options: Record<string, string>) => (
    <fieldset>
      <legend className="font-medium mb-2" style={{ color: "var(--text-primary)" }}>{title}</legend>
      {/* Two columns where the longest word fits beside its box, and one where it does not. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.75rem),1fr))] gap-x-3">
        {Object.entries(options).map(([value, name]) => (
          <label key={value} className="min-h-11 flex items-center gap-2 text-sm cursor-pointer">
            <Checkbox
              checked={form[field].includes(value)}
              onCheckedChange={(checked) =>
                update({ [field]: checked ? [...form[field], value] : form[field].filter((item) => item !== value) })
              }
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center space-x-4">
            <BackButton to="/roommates" />
            <div>
              <h1 className="page-title">Create Listing</h1>
              <p className="page-subtitle">Post your roommate listing</p>
            </div>
          </div>
        </div>
      </div>

      <div className="content-with-header px-6 space-y-6 pb-6">
        <FormSection Icon={Home} color="from-blue-500 to-purple-500" title="Basic Information" text="Tell us about your listing">
          {text("title", "Listing Title *", { placeholder: "e.g., Quiet room near campus" })}
          <Field label="Description" error={triedToSave && problems.description}>
            {(props) => (
              <Textarea
                {...props}
                rows={4}
                placeholder="Describe your place, what you're looking for in a roommate..."
                value={form.description}
                onChange={(event) => update({ description: event.target.value })}
                className="text-base"
              />
            )}
          </Field>

          <Field label="Photos *" error={photoProblem || (triedToSave && photos.length === 0 && "Add at least one photo")}>
            {(props) => (
              <>
                {/* The field itself covers the box, so clicking or dropping a photo anywhere on it works without a second label. */}
                <div
                  className="file-pick relative flex flex-col items-center justify-center gap-2 h-24 border-2 border-dashed rounded-xl text-sm"
                  style={{ borderColor: "var(--border-strong)", background: "var(--surface-secondary)", color: "var(--text-secondary)" }}
                >
                  <input
                    {...props}
                    aria-describedby={["photo-count", props["aria-describedby"]].filter(Boolean).join(" ")}
                    type="file"
                    accept="image/*"
                    multiple
                    aria-disabled={isShrinking} // switched off, it would lose the focus
                    onClick={(event) => isShrinking && event.preventDefault()}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    onChange={(event) => {
                      const files = Array.from(event.target.files ?? []);
                      event.target.value = "";
                      if (!isShrinking) void addPhotos(files); // also those that are dropped on it
                    }}
                  />
                  <Camera className="w-6 h-6" aria-hidden />
                  <span id="photo-count" role="status">
                    {isShrinking ? "Getting photos ready…" : `Add photos (${photos.length} of ${MAX_LISTING_PHOTOS})`}
                  </span>
                </div>
                {photos.length > 0 && (
                  <ul className="mt-3 grid grid-cols-2 gap-3">
                    {photos.map(({ preview }, index) => (
                      <li key={preview} className="relative">
                        <img src={preview} alt={`Photo ${index + 1}`} className="w-full h-28 object-cover rounded-lg" />
                        <button
                          type="button"
                          aria-label={`Remove photo ${index + 1}`}
                          onClick={() => {
                            removePhoto(preview);
                            goTo(document.getElementById(props.id));
                          }}
                          className="absolute top-0 right-0 w-11 h-11 flex items-center justify-center"
                        >
                          <span className="w-7 h-7 flex items-center justify-center rounded-full bg-red-700 text-white">
                            <X className="w-4 h-4" aria-hidden />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Field>
        </FormSection>

        <FormSection Icon={MapPin} color="from-green-500 to-teal-500" title="Location" text="Where is your place located?">
          {text("location", "Street Address *", { placeholder: "e.g., 123 Telegraph Ave", autoComplete: "street-address" })}
          {text("city", "City *", { placeholder: "e.g., Toronto", autoComplete: "address-level2" })}
          {text("state", "State/Province", { placeholder: "e.g., ON", autoComplete: "address-level1" })}
          {text("zipCode", "ZIP/Postal Code", { placeholder: "e.g., M5V 2T6", autoComplete: "postal-code" })}
          {text("university", "University/School", { placeholder: "e.g., University of Toronto" })}
          {text("distanceToCampus", "Distance to Campus", { placeholder: "e.g., 5 min walk, 2 miles" })}
        </FormSection>

        <FormSection Icon={Calendar} color="from-purple-500 to-pink-500" title="Pricing & Availability" text="Whole dollars, without cents">
          {text("rent", "Monthly Rent in dollars *", { placeholder: "950", inputMode: "numeric" })}
          {text("utilities", "Monthly Utilities in dollars", { placeholder: "75", inputMode: "numeric" })}
          {text("availableFrom", "Available From *", { type: "date" })}
          {text("availableTo", "Available Until", { type: "date" })}
        </FormSection>

        <FormSection Icon={Users} color="from-orange-500 to-red-500" title="Housing Details" text="Tell us about the space">
          {choice("roomType", "Room Type")}
          {choice("housingType", "Housing Type")}
        </FormSection>

        <FormSection Icon={GraduationCap} color="from-indigo-500 to-blue-500" title="Roommate Preferences" text="What kind of roommate are you looking for?">
          {choice("genderPreference", "Gender Preference")}
          {choice("studentYear", "Student Year")}
          {choice("studyHabits", "Study Habits")}
          {choice("socialPreferences", "Social Preferences")}
        </FormSection>

        <FormSection Icon={Heart} color="from-pink-500 to-purple-500" title="Lifestyle & Amenities" text="What makes your place special?">
          {checks("lifestylePreferences", "Lifestyle Preferences", lifestyles)}
          {checks("amenities", "Amenities", amenities)}
        </FormSection>

        <FormSection Icon={Mail} color="from-emerald-500 to-cyan-500" title="Contact" text="How people can reach you">
          {text("contactInfo", "Email *", { type: "email", autoComplete: "email", autoCapitalize: "none", spellCheck: false })}
          <p className="text-sm" style={secondaryText}>
            Listings are public. Anyone on the internet can see the address, the photos and this email. You can remove the
            listing at any time.
          </p>
        </FormSection>

        {triedToSave && (Object.keys(problems).length > 0 || photos.length === 0) && (
          <div className="text-center"><FieldError>Some fields above need your attention</FieldError></div>
        )}
      </div>

      <SubmitBar
        label="Create Listing"
        pendingLabel={isShrinking ? "Adding photos…" : "Creating Listing…"}
        isPending={createMutation.isPending || isShrinking}
        onSubmit={save}
        floats={false}
      />
    </div>
  );
}
