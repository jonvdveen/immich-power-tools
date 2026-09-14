export interface IPerson {
  id:            string;
  name:          string;
  birthDate:     Date | null;
  thumbnailPath: string;
  isHidden:      boolean;
  updatedAt:     Date;
  assetCount:   number;
  /** Visible faces on live assets. Only the ?filter= branch of the people list
   *  returns it; the legacy branch does not, hence optional. */
  faceCount?:    number;
  similarity?:   number;
}

interface IPeopleListResponse extends IListData{
  people: IPerson[]
  total: number
}